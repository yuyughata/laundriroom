import Link from "next/link";
import { CustomerShell } from "@/components/shells/CustomerShell";
import { requireProfile } from "@/lib/auth";
import { money, dateShort } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

/** A customer's shop purchases (0069) — their receipts and fulfilment status. */

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = {
  pending: "Awaiting payment", paid: "Paid — being arranged",
  fulfilled: "Delivered / collected", cancelled: "Cancelled",
};

export default async function PurchasesPage() {
  await requireProfile();
  const supabase = createClient();
  const { data } = await supabase
    .from("shop_orders")
    .select("id, code, product_id, product_name, qty, amount, size_label, color, status, created_at")
    .order("created_at", { ascending: false });
  const orders = (data ?? []) as {
    id: string; code: string | null; product_id: string | null; product_name: string;
    qty: number; amount: number; size_label: string | null; color: string | null; status: string; created_at: string;
  }[];

  return (
    <CustomerShell active="/customer/purchases">
      <h1 className="font-display text-2xl text-ink">Purchases</h1>
      <p className="mt-1 text-sm text-slate">Accessories you&apos;ve bought from the laundriroom shop.</p>

      {orders.length === 0 ? (
        <p className="mt-6 rounded-card border border-ink/10 bg-white p-5 text-sm text-slate">
          No purchases yet. You&apos;ll find shop items on any laundry&apos;s page.
        </p>
      ) : (
        <ul className="mt-6 space-y-3">
          {orders.map((o) => (
            <li key={o.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="font-medium text-ink">
                  {o.product_id
                    ? <Link href={`/shop/${o.product_id}`} className="hover:underline">{o.product_name}</Link>
                    : o.product_name}
                  {o.qty > 1 && <span className="text-slate"> × {o.qty}</span>}
                </p>
                {(o.size_label || o.color) && (
                  <p className="text-xs text-slate">{[o.size_label, o.color].filter(Boolean).join(" · ")}</p>
                )}
                <p className="text-xs text-slate">{o.code ?? "—"} · {dateShort(o.created_at)}</p>
              </div>
              <div className="text-right">
                <p className="font-display text-lg text-ink">{money(o.amount)}</p>
                <p className="text-xs text-slate">{STATUS_LABEL[o.status] ?? o.status}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </CustomerShell>
  );
}
