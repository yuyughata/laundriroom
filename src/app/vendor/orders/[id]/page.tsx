import Link from "next/link";
import { notFound } from "next/navigation";
import { VendorShell } from "@/components/shells/VendorShell";
import { getVendorContext } from "@/lib/vendor";
import { createClient } from "@/lib/supabase/server";
import { enabledServices, serviceLabels, type VendorServiceRow } from "@/lib/vendorServices";
import { OrderWorkspace } from "./OrderWorkspace";
import { OrderActivity, type ActivityRow } from "@/components/orders/OrderActivity";
import { OrderContactCard, type OrderContact } from "@/components/orders/OrderContactCard";
import type { Order, OrderItem, ItemType, PriceListRow, Payment, OrderExtra, RiderContact, ServiceExtra } from "@/lib/database.types";

export default async function VendorOrderDetail({ params }: { params: { id: string } }) {
  const ctx = await getVendorContext();
  const supabase = createClient();

  const { data: order } = await supabase.from("orders").select("*").eq("id", params.id).maybeSingle();
  if (!order || (order as Order).vendor_id !== ctx.vendorId) notFound();
  const o = order as Order;

  const [{ data: items }, { data: itemTypes }, { data: prices }, { data: payments }, { data: contactRows }, { data: extras }, { data: activity }, { data: riders }, { data: stageRows }, { data: svcData }, { data: catalog }] =
    await Promise.all([
      supabase.from("order_items").select("*").eq("order_id", o.id).order("sub_code"),
      supabase.from("item_types").select("*").or(`is_global.eq.true,vendor_id.eq.${ctx.vendorId}`).eq("active", true).order("name"),
      supabase.from("price_list").select("*").eq("vendor_id", ctx.vendorId).eq("active", true),
      supabase.from("payments").select("*").eq("order_id", o.id),
      // Customer contact for follow-up. Vendor staff can't read customer profiles
      // directly (RLS), so go through the authorized accessor (0051).
      supabase.rpc("get_order_contact" as never, { p_order: o.id } as never),
      supabase.from("order_extras").select("*").eq("order_id", o.id).order("created_at"),
      // Who did each step (0039); empty if the function isn't there yet.
      supabase.rpc("get_order_activity" as never, { p_order: o.id } as never),
      // Saved riders this staff member can see (their branch's + business-wide); newest use first.
      supabase.from("rider_contacts").select("*").eq("vendor_id", ctx.vendorId).eq("active", true)
        .order("last_used_at", { ascending: false, nullsFirst: false }).order("name").limit(300),
      supabase.from("stage_events").select("stage").eq("order_id", o.id),
      supabase.from("vendor_services").select("service, enabled, label").eq("vendor_id", ctx.vendorId),
      supabase.from("service_extras").select("*").eq("vendor_id", ctx.vendorId).eq("active", true).order("name"),
    ]);
  const svcRows = (svcData ?? []) as VendorServiceRow[];
  const serviceOptions = enabledServices(svcRows);
  const svcLabels = serviceLabels(svcRows);
  const contact = (Array.isArray(contactRows) ? contactRows[0] : null) as OrderContact | null;
  const rows = (Array.isArray(activity) ? activity : []) as ActivityRow[];
  // Item sub-code → the staff member who checked it in.
  const checkedInBy: Record<string, string> = {};
  for (const r of rows) if (r.kind === "item" && r.staff_name) checkedInBy[r.label.split(" · ")[0]] = r.staff_name;

  return (
    <VendorShell active="/vendor/queue" vendorName={ctx.vendorName} isManager={ctx.isManager}
      staffName={ctx.profile.full_name} staffRole={ctx.roleLabel} branchName={ctx.branchName}>
      <Link href="/vendor/queue" className="text-sm text-slate">← Queue</Link>
      {o.notes && (
        <div className="mt-3 rounded-card border border-warn/40 bg-warn/10 p-3 text-sm text-ink">
          📝 <strong>Customer notes:</strong> {o.notes}
          <span className="mt-1 block text-xs text-slate">Check for items to <strong>starch</strong> or that may <strong>bleed</strong> — separate them before washing.</span>
        </div>
      )}
      <OrderWorkspace
        showEarnings={ctx.isManager}
        order={o}
        items={(items ?? []) as OrderItem[]}
        itemTypes={(itemTypes ?? []) as ItemType[]}
        prices={(prices ?? []) as PriceListRow[]}
        paid={((payments ?? []) as Payment[]).some((p) => p.status === "succeeded")}
        customerName={contact?.full_name ?? "Customer"}
        extras={(extras ?? []) as OrderExtra[]}
        catalog={(catalog ?? []) as ServiceExtra[]}
        branchName={ctx.branches.length > 1 || !ctx.branchId
          ? ctx.branches.find((b) => b.id === o.branch_id)?.name ?? null : null}
        checkedInBy={checkedInBy}
        riders={((riders ?? []) as RiderContact[]).filter((r) => !r.branch_id || r.branch_id === o.branch_id)}
        doneStages={((stageRows ?? []) as { stage: string }[]).map((r) => r.stage)}
        serviceOptions={serviceOptions.length ? serviceOptions : undefined}
        svcLabels={svcLabels}
      />
      <div className="mt-5">
        <OrderContactCard contact={contact} orderCode={o.code} />
      </div>
      {(items ?? []).length > 0 && (
        <a href={`/api/invoices/${o.id}`} target="_blank" rel="noopener noreferrer"
          className="btn-ghost mt-4 inline-flex text-sm">Download invoice (PDF)</a>
      )}
      <OrderActivity rows={rows} />
    </VendorShell>
  );
}
