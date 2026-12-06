import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { buildInvoicePdf } from "@/lib/invoice";
import type { Order, OrderItem, ItemType, OrderExtra } from "@/lib/database.types";

export const dynamic = "force-dynamic";

/**
 * Invoice PDF for an order (0066). Generated on demand; RLS scopes the order to
 * its customer, the vendor's staff, or an admin (anyone else gets 404).
 */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const profile = await getProfile();
  if (!profile) return new Response("Unauthorized", { status: 401 });

  const supabase = createClient();
  const { data: order } = await supabase.from("orders").select("*").eq("id", params.id).maybeSingle();
  if (!order) return new Response("Not found", { status: 404 });
  const o = order as Order;

  const [{ data: items }, { data: extras }, { data: vendor }] = await Promise.all([
    supabase.from("order_items").select("*").eq("order_id", o.id).order("sub_code"),
    supabase.from("order_extras").select("*").eq("order_id", o.id),
    supabase.from("vendors").select("name").eq("id", o.vendor_id).maybeSingle(),
  ]);
  const its = (items ?? []) as OrderItem[];
  const typeIds = [...new Set(its.map((i) => i.item_type_id))];
  const { data: itemTypes } = typeIds.length
    ? await supabase.from("item_types").select("*").in("id", typeIds)
    : { data: [] as ItemType[] };

  const pdf = await buildInvoicePdf({
    order: o,
    items: its,
    itemTypes: (itemTypes ?? []) as ItemType[],
    extras: (extras ?? []) as OrderExtra[],
    vendorName: (vendor as { name?: string } | null)?.name ?? "laundriroom",
  });

  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="invoice-${o.code}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
