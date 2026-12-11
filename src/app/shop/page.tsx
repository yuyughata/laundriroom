import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import { getProfile } from "@/lib/auth";
import { siteUrl } from "@/lib/vendorProfile";
import { createClient } from "@/lib/supabase/server";
import { ShopGrid, type ShopCard } from "./ShopGrid";

/**
 * Laundriroom Marketplace — the public storefront listing every active shop
 * product (0069/0071). Anyone can browse; buying happens on the item page.
 */

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const base = siteUrl();
  return {
    metadataBase: new URL(base),
    title: "Laundriroom Marketplace",
    description: "Laundry accessories from laundriroom — delivered or collected.",
    openGraph: {
      type: "website",
      url: `${base}/shop`,
      title: "Laundriroom Marketplace",
      description: "Laundry accessories from laundriroom — delivered or collected.",
    },
  };
}

export default async function ShopIndexPage() {
  const [{ data }, viewer] = await Promise.all([
    createClient()
      .from("shop_products")
      .select("id, name, description, price, image_path, sizes")
      .eq("active", true)
      .order("sort", { ascending: true })
      .order("created_at", { ascending: false }),
    getProfile(),
  ]);

  const products: ShopCard[] = ((data ?? []) as any[]).map((p) => ({
    id: p.id, name: p.name, description: p.description, price: p.price,
    image_path: p.image_path, hasSizes: Array.isArray(p.sizes) && p.sizes.length > 0,
  }));

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="flex items-center justify-between">
        <Link href="/" aria-label="laundriroom home"><Logo /></Link>
        {viewer?.role === "customer"
          ? <Link href="/customer/purchases" className="text-sm text-slate hover:text-ink">My purchases</Link>
          : <Link href="/" className="text-sm text-slate hover:text-ink">Home</Link>}
      </div>

      <header className="mt-6">
        <h1 className="font-display text-3xl text-ink">Laundriroom Marketplace</h1>
        <p className="mt-1 text-sm text-slate">
          Laundry accessories, sold by laundriroom. Pay online — we deliver or you collect.
        </p>
      </header>

      <ShopGrid products={products} />
    </main>
  );
}
