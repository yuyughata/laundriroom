import { buildReportPdf, pdfMoney, type ReportInput } from "@/lib/pdf";
import { SERVICE_LABEL } from "@/lib/format";
import type { Order, OrderItem, ItemType, OrderExtra } from "@/lib/database.types";

/**
 * Itemised invoice for an order (0066), rendered with the shared pdf-lib report
 * builder. Lists each item, applied premium extras, trips/markups and discounts,
 * summing to the order total. Used by the download route and attached to the
 * "order priced" email.
 */
export function buildInvoicePdf(data: {
  order: Order;
  items: OrderItem[];
  itemTypes: ItemType[];
  extras: OrderExtra[];
  vendorName: string;
  branchName?: string | null;
}): Promise<Uint8Array> {
  const { order: o, items, itemTypes, extras, vendorName, branchName } = data;
  const typeName = (id: string) => itemTypes.find((t) => t.id === id)?.name ?? "Item";
  const applied = extras.filter((e) => e.applied !== false);
  const itemExtras = (itemId: string) => applied.filter((e) => e.order_item_id === itemId);
  const orderExtras = applied.filter((e) => !e.order_item_id);

  const rows: string[][] = [];

  if (o.wash_dry) {
    rows.push(["Wash & dry only (bulk)", pdfMoney(o.items_total)]);
  } else {
    for (const it of items) {
      const price = Number(it.customer_price ?? it.price_at_checkin);
      rows.push([`${it.sub_code} · ${typeName(it.item_type_id)} · ${SERVICE_LABEL[it.service]}`, pdfMoney(price)]);
      for (const e of itemExtras(it.id)) rows.push([`   + ${e.name}`, pdfMoney(Number(e.price))]);
    }
  }
  for (const e of orderExtras) rows.push([`Premium extra: ${e.name}`, pdfMoney(Number(e.price))]);
  if (o.premium_fee > 0) rows.push(["Premium service", pdfMoney(o.premium_fee)]);
  if (o.express_fee > 0) rows.push(["Express", pdfMoney(o.express_fee)]);
  if (o.pickup_fee > 0) rows.push(["Pickup", pdfMoney(o.pickup_fee)]);
  if (o.delivery_fee > 0) rows.push(["Delivery", pdfMoney(o.delivery_fee)]);
  if (o.reschedule_penalty > 0) rows.push(["Re-delivery penalty", pdfMoney(o.reschedule_penalty)]);
  if (o.discount > 0) rows.push([`Promo ${o.promo_code ?? ""}`.trim(), "- " + pdfMoney(o.discount)]);
  if (o.bulk_discount > 0) rows.push(["Bulk discount", "- " + pdfMoney(o.bulk_discount)]);

  const meta = [
    `Order ${o.code}`,
    `Laundry: ${vendorName}${branchName ? ` (${branchName})` : ""}`,
    `Status: ${o.total_confirmed_at ? "Total confirmed" : "In progress"}`,
    `Payment: ${o.payment_timing === "on_delivery" ? "Pay on delivery" : "Pay online"}`,
    `Generated ${new Date().toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}`,
  ];

  const input: ReportInput = {
    title: "Invoice",
    meta,
    columns: [
      { header: "Description", width: 78, align: "left" },
      { header: "Amount", width: 22, align: "right" },
    ],
    rows,
    totalsRow: ["Total", pdfMoney(o.total)],
  };
  return buildReportPdf(input);
}
