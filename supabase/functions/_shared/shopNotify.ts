// deno-lint-ignore-file no-explicit-any
// ============================================================================
// Settle a platform shop purchase (0069) and email the customer + admins.
// Shared by paystack-webhook and flutterwave-webhook. A shop purchase is a
// `shop_orders` row carrying its own provider reference — it is NOT an order,
// so there is no `payments` row and no payout. Idempotent: a reference already
// marked paid returns true without re-sending emails.
//
// Self-contained on purpose (own small Ink & Ivory email builder) so the
// webhooks don't have to bundle the large _shared/emails.ts. The designed
// in-app previews live in src/lib/emails.ts (shop_purchase_customer/_admin).
// ============================================================================
import { providerKey } from './secrets.ts';

const INK = '#0F1B2D', IVORY = '#F8F5EF', CHAMP = '#C6A664', TEAL = '#5FB3A8', SLATE = '#5B6678';

const trimSlash = (s: string) => (s && s.endsWith('/') ? s.slice(0, -1) : s) || '';

const NGN = (n: number) =>
  '₦' + new Intl.NumberFormat('en-NG', { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0));

const esc = (s: unknown) =>
  String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function email(opts: {
  site: string; accent: string; heading: string; intro: string;
  rows: { label: string; value: string }[]; note?: string;
  button?: { label: string; url: string };
}): string {
  const rows = opts.rows.map((r) =>
    `<tr>
      <td style='padding:10px 12px 10px 0;border-bottom:1px solid #ECE7DD;font-family:Arial,sans-serif;color:${SLATE};font-size:14px;'>${esc(r.label)}</td>
      <td align='right' style='padding:10px 0;border-bottom:1px solid #ECE7DD;font-family:Arial,sans-serif;color:${INK};font-size:14px;font-weight:600;'>${esc(r.value)}</td>
    </tr>`).join('');
  const button = opts.button
    ? `<table role='presentation' cellpadding='0' cellspacing='0' style='margin:24px 0 8px;'>
        <tr><td style='border-radius:999px;background:${INK};'>
          <a href='${esc(opts.button.url)}' target='_blank' style='display:inline-block;padding:13px 28px;font-family:Arial,sans-serif;font-size:15px;font-weight:600;color:${IVORY};text-decoration:none;border-radius:999px;'>${esc(opts.button.label)}</a>
        </td></tr>
       </table>`
    : '';
  const note = opts.note
    ? `<p style='margin:20px 0 0;font-family:Arial,sans-serif;font-size:13px;line-height:1.5;color:${SLATE};'>${esc(opts.note)}</p>`
    : '';
  const icon = `${trimSlash(opts.site)}/brand/mark-email.png`;
  return `<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><meta name='color-scheme' content='light'></head>
<body style='margin:0;padding:0;background:${IVORY};'>
<table role='presentation' width='100%' cellpadding='0' cellspacing='0' style='background:${IVORY};padding:28px 16px;'><tr><td align='center'>
  <table role='presentation' width='100%' cellpadding='0' cellspacing='0' style='max-width:560px;width:100%;'>
    <tr><td style='padding:4px 4px 20px;'>
      <table role='presentation' cellpadding='0' cellspacing='0'><tr>
        <td style='padding-right:9px;vertical-align:middle;'><img src='${esc(icon)}' width='32' height='24' alt='' style='display:block;width:32px;height:24px;border:0;'></td>
        <td style='vertical-align:middle;'><span style='font-family:Arial,sans-serif;font-size:21px;font-weight:700;color:${INK};letter-spacing:-.3px;'>laundriroom</span></td>
      </tr></table>
    </td></tr>
    <tr><td style='background:#FFFFFF;border:1px solid #EFEAE0;border-radius:16px;overflow:hidden;'>
      <div style='height:4px;background:${opts.accent};'></div>
      <div style='padding:32px 32px 28px;'>
        <h1 style='margin:0 0 18px;font-family:Georgia,serif;font-size:24px;line-height:1.25;color:${INK};font-weight:700;'>${esc(opts.heading)}</h1>
        <p style='margin:0 0 16px;font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#2B3A52;'>${esc(opts.intro)}</p>
        <table role='presentation' width='100%' cellpadding='0' cellspacing='0' style='margin:8px 0 4px;border-collapse:collapse;'>${rows}</table>
        ${button}${note}
      </div>
    </td></tr>
    <tr><td style='padding:22px 8px;'><p style='margin:0;font-family:Arial,sans-serif;font-size:12px;color:${SLATE};'>laundriroom — laundry, handled.</p></td></tr>
  </table>
</td></tr></table></body></html>`;
}

async function send(key: string, from: string, to: string, subject: string, html: string) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, subject, html }),
  });
  if (!res.ok) throw new Error(await res.text());
}

/**
 * Mark the shop_order with this provider reference paid and notify everyone.
 * Returns true if the reference belongs to a shop order (handled), false if not.
 */
export async function settleShopOrder(db: any, reference: string, site: string): Promise<boolean> {
  if (!reference) return false;
  const { data: order } = await db
    .from('shop_orders')
    .select('id, code, product_name, qty, amount, size_label, color, status, customer_id')
    .eq('reference', reference)
    .maybeSingle();
  if (!order) return false;                       // not a shop purchase
  if (order.status !== 'pending') return true;    // already settled

  // A "Size · Colour" row shown on both receipts when the item had variants.
  const variant = [order.size_label, order.color].filter(Boolean).join(' · ');
  const variantRow = variant ? [{ label: 'Variant', value: variant }] : [];

  await db.from('shop_orders')
    .update({ status: 'paid', paid_at: new Date().toISOString() })
    .eq('id', order.id);

  // Best-effort notifications — never fail the webhook over email.
  try {
    const key = await providerKey(db, 'resend');
    const { data: integ } = await db.from('integration_settings')
      .select('status, config').eq('provider', 'resend').maybeSingle();
    if (!key || integ?.status !== 'connected') return true;
    const from = integ?.config?.from ?? 'laundriroom <notifications@laundriroom.example>';

    const { data: customer } = await db.from('profiles')
      .select('full_name, email, phone').eq('id', order.customer_id).maybeSingle();

    if (customer?.email) {
      const html = email({
        site, accent: TEAL, heading: 'Payment received',
        intro: `Hi ${customer.full_name ?? 'there'}, thanks for your purchase from the laundriroom shop. We've received your payment and our team will be in touch to arrange pickup or delivery.`,
        rows: [
          { label: 'Item', value: order.product_name },
          ...variantRow,
          { label: 'Quantity', value: String(order.qty) },
          { label: 'Total paid', value: NGN(order.amount) },
          { label: 'Reference', value: order.code },
        ],
        note: 'Keep this email as your receipt.',
      });
      await send(key, from, customer.email, `Payment received — ${order.code}`, html).catch(() => {});
    }

    const { data: admins } = await db.from('profiles')
      .select('email').in('role', ['platform_admin', 'support_agent']).eq('status', 'active');
    const adminEmails: string[] = (admins ?? []).map((a: any) => a.email).filter(Boolean);
    if (adminEmails.length) {
      const html = email({
        site, accent: CHAMP, heading: 'New shop sale',
        intro: 'A customer has paid for a shop item. Arrange pickup or delivery, then mark it fulfilled in the dashboard.',
        rows: [
          { label: 'Item', value: order.product_name },
          ...variantRow,
          { label: 'Quantity', value: String(order.qty) },
          { label: 'Total', value: NGN(order.amount) },
          { label: 'Customer', value: customer?.full_name ?? '—' },
          { label: 'Phone', value: customer?.phone ?? '—' },
          { label: 'Email', value: customer?.email ?? '—' },
          { label: 'Reference', value: order.code },
        ],
        button: { label: 'Open Shop sales', url: `${trimSlash(site)}/admin/shop` },
      });
      for (const to of adminEmails) {
        await send(key, from, to, `New shop sale — ${order.product_name} (${order.code})`, html).catch(() => {});
      }
    }
  } catch (_e) { /* notifications are best-effort */ }

  return true;
}
