import { AdminShell } from "@/components/shells/AdminShell";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ShopManager, SalesList, type ShopProduct, type ShopSale } from "./ShopAdminClient";

export const dynamic = "force-dynamic";

export default async function AdminShopPage() {
  const profile = await requireProfile();
  const supabase = createClient();

  const [{ data: products }, { data: sales }] = await Promise.all([
    supabase.from("shop_products")
      .select("id, name, description, price, image_path, image_paths, sizes, colors, active")
      .order("active", { ascending: false }).order("created_at", { ascending: false }),
    supabase.from("shop_orders")
      .select("id, code, product_name, qty, amount, size_label, color, status, paid_at, created_at, profiles:customer_id(full_name, phone, email)")
      .in("status", ["paid", "fulfilled"])
      .order("paid_at", { ascending: false }),
  ]);

  const productList = (products ?? []) as ShopProduct[];
  const saleList: ShopSale[] = ((sales ?? []) as any[]).map((s) => ({
    id: s.id, code: s.code, product_name: s.product_name, qty: s.qty, amount: s.amount,
    size_label: s.size_label ?? null, color: s.color ?? null,
    status: s.status, paid_at: s.paid_at, created_at: s.created_at,
    customer_name: s.profiles?.full_name ?? null,
    customer_phone: s.profiles?.phone ?? null,
    customer_email: s.profiles?.email ?? null,
  }));

  return (
    <AdminShell active="/admin/shop" name={profile.full_name} role={profile.role}>
      <h1 className="font-display text-2xl text-ink">Shop</h1>
      <p className="mt-1 max-w-2xl text-sm text-slate">
        The platform&apos;s own storefront. Products you add here appear on every laundry&apos;s public page.
        Customers pay online and the money is the platform&apos;s — you&apos;ll be emailed each sale to arrange
        pickup or delivery.
      </p>

      <div className="mt-8"><ShopManager products={productList} /></div>

      <div className="mt-12">
        <h2 className="font-display text-lg text-ink">Sales</h2>
        <p className="mt-1 text-sm text-slate">Paid purchases to fulfil. Mark each one fulfilled once it&apos;s collected or delivered.</p>
        <SalesList sales={saleList} />
      </div>
    </AdminShell>
  );
}
