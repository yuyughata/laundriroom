// deno-lint-ignore-file no-explicit-any
// ============================================================================
// send-notification — the one place that turns an event into messages.
// Reads the admin's notification_rules + templates, resolves recipients, and
// dispatches on each active channel via an adapter. A channel only fires once
// its provider is connected (integration_settings.status).
//
// Call it from server code (or a DB webhook) with JSON
//   { event, order_id?, user_id?, ticket_id?, context?, skip_recipients? }
// and `Authorization: Bearer <service key>` (old JWT or new sb_secret_ key —
// see _shared/auth.ts); other callers get 401. `site_url` (the app's address)
// builds links and the email icon when the SITE_URL secret isn't set.
//   order_id  → order events; recipients from the rule ('customer', 'admin')
//   user_id   → account events, sent to that account holder
//   ticket_id → support events; ticket details are read from the database
//   vendor_action_id → review-quality steps (inquiry / warning / suspension),
//               sent to the vendor's managers; the message is read from the DB
// review_low (order_id) also reads the order's review (rating + comment).
// Recipient 'admin' = every active platform_admin and support_agent;
// 'vendor' = the order's vendor's active managers and attendants;
// 'customer' = the order's or the ticket's customer. skip_recipients drops
// groups for this send (e.g. ['vendor'] when the vendor's own staff entered it).
//
// Keys: entered on Admin → Integrations (kept in Vault, 0046); the function
// secrets RESEND_API_KEY / WHATSAPP_API_TOKEN still work as a fallback.
// Phone number ID on Admin → Integrations (or WHATSAPP_PHONE_ID).
// Deploy:  supabase functions deploy send-notification
// ============================================================================
import { createClient } from "jsr:@supabase/supabase-js@2";
import { EMAIL_TEMPLATES, setEmailAssetBase } from "../_shared/emails.ts";
import { isServiceCaller } from "../_shared/auth.ts";
import { providerKey } from "../_shared/secrets.ts";

type Channel = "email" | "whatsapp" | "sms";
type Recipient = { email: string | null; phone: string | null; vars: Record<string, string> };

const TICKET_STATUS: Record<string, string> = {
  open: "Open", in_progress: "In progress", resolved: "Resolved", closed: "Closed",
};

Deno.serve(async (req: Request) => {
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // Server-to-server only: the caller must present the service key.
  // Otherwise anyone holding the public anon key could make us message people.
  if (!(await isServiceCaller(req))) {
    return json({ error: "unauthorized" }, 401);
  }

  const db = createClient(SUPABASE_URL, SERVICE_KEY);

  const { event, order_id = null, user_id = null, ticket_id = null, vendor_action_id = null, context = {}, skip_recipients = [], site_url = "" } =
    await req.json().catch(() => ({}));
  const SITE = (Deno.env.get("SITE_URL") || (/^https?:\/\//.test(String(site_url)) ? String(site_url) : "") || "http://localhost:3000").replace(/\/$/, "");
  setEmailAssetBase(SITE); // email header icon is served by the app
  if (!event) return json({ error: "event required" }, 400);

  const { data: rule } = await db.from("notification_rules").select("*").eq("event", event).maybeSingle();
  if (!rule || !rule.enabled || rule.channels.length === 0) {
    return json({ skipped: true, reason: "no active rule" });
  }

  // Which providers are connected right now.
  const { data: integrations } = await db.from("integration_settings").select("provider, status, config");
  const connected = new Map<string, any>((integrations ?? []).map((i: any) => [i.provider, i]));
  for (const i of connected.values()) i.key = await providerKey(db, i.provider);

  // Shared variables for the templates, then who gets the message.
  const base: Record<string, string> = {};
  // A support reply quotes the latest support message; other ticket events
  // quote the customer's latest message.
  if (ticket_id) Object.assign(base, await ticketVars(db, ticket_id, SITE, event === "ticket_reply"));
  if (order_id) Object.assign(base, await orderVars(db, order_id, SITE));
  if (order_id && event === "review_low") Object.assign(base, await reviewVars(db, order_id, SITE));
  let actionVendor: string | null = null;
  if (vendor_action_id) {
    const av = await vendorActionVars(db, vendor_action_id, SITE);
    if (!av) return json({ skipped: true, reason: "action not found" });
    actionVendor = av.vendor_id;
    Object.assign(base, av.vars);
  }

  const recipients: Recipient[] = user_id
    ? await resolveUser(db, user_id)
    : actionVendor
    ? await resolveVendorStaff(db, actionVendor, {}, null, true)
    : await resolveRecipients(
        db, order_id, ticket_id,
        (rule.recipients ?? []).filter((r: string) => !(Array.isArray(skip_recipients) && skip_recipients.includes(r))),
        SITE,
      );

  const results: any[] = [];
  for (const channel of rule.channels as Channel[]) {
    const provider = channel === "email" ? "resend" : channel;
    const integ = connected.get(provider);
    if (!integ || integ.status !== "connected") {
      await log(db, event, channel, order_id, null, "skipped", "provider not configured");
      results.push({ channel, status: "skipped" });
      continue;
    }

    // Email uses the designed Ink & Ivory HTML templates; WhatsApp/SMS use the
    // plain-text templates stored in notification_templates.
    const { data: tpl } = await db.from("notification_templates")
      .select("subject, body").eq("event", event).eq("channel", channel).maybeSingle();

    for (const to of recipients) {
      const address = channel === "email" ? to.email : toPhoneNumber(to.phone);
      if (!address) {
        await log(db, event, channel, order_id, null, "skipped", `recipient has no ${channel === "email" ? "email" : "phone"}`);
        results.push({ channel, status: "skipped", reason: "no address" });
        continue;
      }
      const vars = { ...base, ...context, ...to.vars };
      try {
        if (channel === "email" && EMAIL_TEMPLATES[event]) {
          const { subject, html, text } = EMAIL_TEMPLATES[event](vars);
          const attachments = event === "order_priced" && vars.invoice_url
            ? [{ filename: `invoice-${vars.order_code ?? "order"}.pdf`, path: String(vars.invoice_url) }]
            : undefined;
          await sendEmail(address, subject, html, text, integ, attachments);
        } else {
          const body = render(tpl?.body ?? "{{order_code}}", vars);
          await dispatch(channel, address, tpl?.subject ?? "laundriroom", body, integ);
        }
        await log(db, event, channel, order_id, address, "sent", null);
        results.push({ channel, to: address, status: "sent" });
      } catch (e) {
        await log(db, event, channel, order_id, address, "failed", String(e));
        results.push({ channel, to: address, status: "failed", error: String(e) });
      }
    }
  }

  return json({ event, results });
});

// ─── Recipients & variables ─────────────────────────────────────────────────
async function resolveUser(db: any, userId: string): Promise<Recipient[]> {
  const { data: p } = await db.from("profiles").select("email, phone, full_name").eq("id", userId).maybeSingle();
  if (!p) return [];
  return [{ email: p.email ?? null, phone: p.phone ?? null, vars: { customer_name: p.full_name ?? "", email: p.email ?? "" } }];
}

const firstName = (n: string | null | undefined) => (n ?? "").trim().split(/\s+/)[0] ?? "";

/** Admins & support agents who should hear about platform events. */
async function resolveAdmins(db: any, extra: Record<string, string> = {}): Promise<Recipient[]> {
  const { data } = await db.from("profiles").select("email, phone, full_name")
    .in("role", ["platform_admin", "support_agent"]).eq("status", "active");
  return (data ?? []).map((p: any) => ({
    email: p.email ?? null, phone: p.phone ?? null,
    vars: { admin_name: firstName(p.full_name), recipient_name: firstName(p.full_name), ...extra },
  }));
}

/**
 * The vendor's active managers and attendants (riders have no login). For a
 * branch order: that branch's staff plus business-wide staff (branch_id null).
 */
async function resolveVendorStaff(
  db: any, vendorId: string, extra: Record<string, string> = {}, branchId: string | null = null, managersOnly = false,
): Promise<Recipient[]> {
  let { data, error } = await db.from("vendor_memberships")
    .select("role, branch_id, profile:profile_id(email, phone, full_name, status)")
    .eq("vendor_id", vendorId).in("role", ["vendor_manager", "attendant"]);
  if (error) {
    // Database without branches yet (migration 0033): everyone at the vendor.
    ({ data } = await db.from("vendor_memberships")
      .select("role, profile:profile_id(email, phone, full_name, status)")
      .eq("vendor_id", vendorId).in("role", ["vendor_manager", "attendant"]));
  }
  return (data ?? [])
    .filter((m: any) => m.profile && m.profile.status === "active")
    .filter((m: any) => !branchId || !m.branch_id || m.branch_id === branchId)
    // Managers only (review-quality steps): business-wide managers where branches exist.
    .filter((m: any) => !managersOnly || (m.role === "vendor_manager" && !m.branch_id))
    .map((m: any) => ({
      email: m.profile.email ?? null, phone: m.profile.phone ?? null,
      vars: { recipient_name: firstName(m.profile.full_name), ...extra },
    }));
}

async function resolveRecipients(
  db: any, orderId: string | null, ticketId: string | null, roles: string[], site: string,
): Promise<Recipient[]> {
  const out: Recipient[] = [];
  if (roles.includes("admin")) {
    out.push(...await resolveAdmins(db, orderId ? { order_url: `${site}/admin/orders`, quality_url: `${site}/admin/quality` } : {}));
  }
  if (orderId && roles.includes("vendor")) {
    const { data: o } = await db.from("orders").select("vendor_id").eq("id", orderId).maybeSingle();
    const { data: ob } = await db.from("orders").select("branch_id").eq("id", orderId).maybeSingle(); // null before 0033
    if (o?.vendor_id) {
      out.push(...await resolveVendorStaff(db, o.vendor_id, { order_url: `${site}/vendor/orders/${orderId}` }, ob?.branch_id ?? null));
    }
  }
  if (ticketId && roles.includes("customer")) {
    const { data: t } = await db.from("support_tickets")
      .select("customer:customer_id(email, phone, full_name)").eq("id", ticketId).maybeSingle();
    const c = t?.customer;
    if (c) out.push({ email: c.email ?? null, phone: c.phone ?? null, vars: { customer_name: c.full_name ?? "" } });
  } else if (orderId && roles.includes("customer")) {
    const { data: order } = await db.from("orders")
      .select("customer:customer_id(email, phone, full_name)").eq("id", orderId).maybeSingle();
    const c = order?.customer;
    if (c) out.push({ email: c.email ?? null, phone: c.phone ?? null, vars: { customer_name: c.full_name ?? "" } });
  }
  // Someone can hold two roles (e.g. an admin who is also vendor staff):
  // send each address once.
  const seen = new Set<string>();
  return out.filter((r) => {
    const key = `${r.email ?? ""}|${r.phone ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Order details come from the database, never from the caller. */
async function orderVars(db: any, orderId: string, site: string): Promise<Record<string, string>> {
  const { data: o } = await db.from("orders")
    .select("id, code, total, entry_mode, return_mode, service_tier, turnaround, payment_timing, notes, pickup_address_id, customer_id, created_by, vendor:vendor_id(name), customer:customer_id(full_name, email, phone)")
    .eq("id", orderId).maybeSingle();
  if (!o) return {};
  // Entered by someone other than the customer (vendor staff or an admin)?
  let placedBy = "";
  if (o.created_by && o.created_by !== o.customer_id) {
    const { data: who } = await db.from("profiles").select("full_name, role").eq("id", o.created_by).maybeSingle();
    if (who) {
      const staff = ["platform_admin", "support_agent"].includes(who.role) ? "laundriroom admin" : `${o.vendor?.name ?? "vendor"} staff`;
      placedBy = `${staff} · ${who.full_name ?? ""}`.trim();
    }
  }
  let address = "";
  if (o.pickup_address_id) {
    const { data: a } = await db.from("customer_addresses").select("line1, area, city").eq("id", o.pickup_address_id).maybeSingle();
    if (a) address = [a.line1, a.area, a.city].filter(Boolean).join(", ");
  }
  const { data: extras } = await db.from("order_extras").select("name").eq("order_id", orderId);
  // Branch (migration 0033): named when the business has more than one.
  let branchLine = "";
  const { data: ob } = await db.from("orders").select("branch:branch_id(name, address_line, area, vendor_id)").eq("id", orderId).maybeSingle();
  if (ob?.branch) {
    const { count } = await db.from("branches").select("id", { count: "exact", head: true })
      .eq("vendor_id", ob.branch.vendor_id).eq("active", true);
    if ((count ?? 0) > 1) branchLine = [ob.branch.name, ob.branch.address_line || ob.branch.area].filter(Boolean).join(" · ");
  }
  // Invoice (0066): a signed link to the stored PDF, if present. Also attached
  // to the order_priced email.
  let invoice_url = "";
  try {
    const { data: signed } = await db.storage.from("invoices").createSignedUrl(`${o.id}.pdf`, 60 * 60 * 24 * 7);
    if (signed?.signedUrl) invoice_url = signed.signedUrl;
  } catch { /* no invoice stored yet */ }
  const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
  return {
    order_code: o.code,
    total: String(o.total),
    invoice_url,
    vendor_name: o.vendor?.name ?? "",
    customer_name: o.customer?.full_name ?? "",
    customer_email: o.customer?.email ?? "",
    customer_phone: o.customer?.phone ?? "",
    entry_line: o.entry_mode === "pickup" ? "Pickup from customer" : "Customer drops off",
    return_mode_line: o.return_mode === "delivery" ? "Deliver back to customer" : "Customer collects",
    service_line: `${cap(o.service_tier ?? "standard")} · ${cap(o.turnaround ?? "normal")}`,
    payment_line: o.payment_timing === "on_delivery" ? "Pay on delivery" : "Pay online",
    extras_line: (extras ?? []).map((e: any) => e.name).join(", "),
    address_line: address,
    notes: o.notes ?? "",
    placed_by_line: placedBy,
    branch_line: branchLine,
    track_url: `${site}/customer/orders/${o.id}`,
  };
}

/** The order's review, for review_low. */
async function reviewVars(db: any, orderId: string, site: string): Promise<Record<string, string>> {
  const { data: r } = await db.from("reviews").select("rating, comment").eq("order_id", orderId).maybeSingle();
  if (!r) return {};
  const comment = String(r.comment ?? "").replace(/\s+/g, " ").trim();
  return {
    rating: String(r.rating),
    review_comment: comment ? (comment.length > 280 ? comment.slice(0, 277) + "…" : comment) : "(no comment)",
    reviews_url: `${site}/vendor/reviews`,
  };
}

/** A review-quality step (inquiry / warning / suspension) and its vendor. */
async function vendorActionVars(db: any, actionId: string, site: string) {
  const { data: a } = await db.from("vendor_quality_actions")
    .select("vendor_id, stage, message, vendor:vendor_id(name)").eq("id", actionId).maybeSingle();
  if (!a) return null;
  const { data: rv } = await db.from("reviews").select("rating, created_at")
    .eq("vendor_id", a.vendor_id).lte("rating", 2).gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString());
  return {
    vendor_id: a.vendor_id as string,
    vars: {
      vendor_name: a.vendor?.name ?? "",
      action_stage: a.stage,
      action_message: String(a.message ?? "").trim(),
      bad_reviews_30: String((rv ?? []).length),
      reviews_url: `${site}/vendor/reviews`,
      support_url: `${site}/vendor/reviews`,
    } as Record<string, string>,
  };
}

/** Ticket details come from the database, never from the caller. */
async function ticketVars(db: any, ticketId: string, site: string, fromSupport = false): Promise<Record<string, string>> {
  const { data: t } = await db.from("support_tickets")
    .select("id, number, subject, category, subcategory, other_text, status, customer:customer_id(full_name, email, phone), order:order_id(code)")
    .eq("id", ticketId).maybeSingle();
  if (!t) return {};
  const { data: last } = await db.from("support_messages").select("body")
    .eq("ticket_id", ticketId).eq("from_support", fromSupport)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  const excerpt = String(last?.body ?? "").replace(/\s+/g, " ").trim();
  return {
    ticket_number: String(t.number),
    subject: t.subject ?? "",
    category: [t.category, t.subcategory !== "Other" ? t.subcategory : t.other_text].filter(Boolean).join(" · "),
    ticket_status: TICKET_STATUS[t.status] ?? t.status,
    customer_name: t.customer?.full_name || "A customer",
    customer_email: t.customer?.email ?? "",
    customer_phone: t.customer?.phone ?? "",
    order_code: t.order?.code ?? "",
    message_excerpt: excerpt.length > 280 ? excerpt.slice(0, 277) + "…" : excerpt,
    ticket_url: `${site}/admin/support/${t.id}`,
    customer_ticket_url: `${site}/customer/support/${t.id}`,
  };
}

/** Phone → international digits for WhatsApp/SMS (Nigerian 0803… → 234803…). */
export function toPhoneNumber(raw: string | null): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = "234" + d.slice(1);
  return d.length >= 10 ? d : null;
}

// ─── Channel adapters ───────────────────────────────────────────────────────
/** Send a designed HTML email (with a plain-text part) via Resend. */
async function sendEmail(to: string, subject: string, html: string, text: string, integ: any, attachments?: { filename: string; path: string }[]) {
  const key = integ.key;
  if (!key) throw new Error("Resend API key missing: add it on Admin → Integrations");
  const payload: Record<string, unknown> = { from: integ.config?.from ?? "laundriroom <notifications@laundriroom.example>", to, subject, html, text };
  if (attachments?.length) payload.attachments = attachments;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
}

/**
 * WhatsApp Cloud API (Meta). Business-initiated messages need an approved
 * template: set its name (and language) on Admin → Integrations → WhatsApp.
 * The template must have one body variable, {{1}}, which receives the
 * rendered message. Without a template, a plain text message is sent — Meta
 * only delivers those within 24 hours of the recipient last messaging you.
 */
async function sendWhatsApp(to: string, body: string, integ: any) {
  const token = integ.key;
  if (!token) throw new Error("WhatsApp access token missing: add it on Admin → Integrations");
  const phoneId = integ.config?.phone_id || Deno.env.get("WHATSAPP_PHONE_ID");
  if (!phoneId) throw new Error("WhatsApp phone number ID missing");
  // Template parameters can't contain newlines/tabs or 4+ spaces in a row.
  const text = body.replace(/\s+/g, " ").trim().slice(0, 1000);
  const template = String(integ.config?.template ?? "").trim();
  const payload = template
    ? {
        messaging_product: "whatsapp", to, type: "template",
        template: {
          name: template,
          language: { code: String(integ.config?.template_lang || "en").trim() },
          components: [{ type: "body", parameters: [{ type: "text", text }] }],
        },
      }
    : { messaging_product: "whatsapp", to, type: "text", text: { preview_url: false, body: text } };
  const version = Deno.env.get("WHATSAPP_GRAPH_VERSION") ?? "v21.0";
  const res = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`WhatsApp ${res.status}: ${await res.text()}`);
}

async function dispatch(channel: Channel, to: string, subject: string, body: string, integ: any) {
  if (channel === "email") {
    await sendEmail(to, subject, `<p>${body}</p>`, body, integ);
    return;
  }
  if (channel === "whatsapp") {
    await sendWhatsApp(to, body, integ);
    return;
  }
  if (channel === "sms") {
    // SMS provider (Nigerian routes) — framework ready; wire your provider here.
    throw new Error("SMS adapter not implemented in this build");
  }
}

function render(tpl: string, vars: Record<string, string>) {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? "");
}

async function log(db: any, event: string, channel: string, order_id: string | null, recipient: string | null, status: string, detail: string | null) {
  await db.from("notification_log").insert({ event, channel, order_id, recipient, status, detail });
}

function json(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
}
