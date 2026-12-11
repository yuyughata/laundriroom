import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Logo } from "@/components/ui/Logo";
import { ShareButton } from "@/components/ui/ShareButton";
import { getProfile } from "@/lib/auth";
import { money } from "@/lib/format";
import { siteUrl } from "@/lib/vendorProfile";
import { createClient } from "@/lib/supabase/server";
import { BuyBox } from "./BuyBox";
import { Gallery } from "./Gallery";

/**
 * A platform shop item (0069). Public: anyone can view it; buying needs a
 * customer account (the Buy button sends signed-out visitors to sign in and
 * back). The money is the platform's — after payment the platform arranges
 * pickup or delivery.
 */

export const dynamic = "force-dynamic";

type ShopSize = { label: string; price: number };
type Product = { id: string; name: string; description: string | null; price: number; image_path: string | null; image_paths: string[]; sizes: ShopSize[]; colors: string[]; active: boolean };

async function load(id: string): Promise<Product | null> {
  // uuid guard — a non-uuid id would error the query.
  if (!/^[0-9a-f-]{32,36}$/i.test(id)) return null;
  const { data } = await createClient()
    .from("shop_products").select("id, name, description, price, image_path, image_paths, sizes, colors, active")
    .eq("id", id).maybeSingle();
  const p = data as Product | null;
  return p && p.active ? p : null;
}

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const base = siteUrl();
  let p: Product | null = null;
  try { p = await load(params.id); } catch { p = null; }
  if (!p) return { metadataBase: new URL(base), title: "Shop — laundriroom" };

  const desc = p.description ?? `Buy ${p.name} from the laundriroom shop.`;
  // The product's cover photo drives the WhatsApp / social link preview. It's an
  // absolute Supabase public URL already; passing it through metadataBase keeps
  // it absolute and lets the crawler fetch it.
  const image = p.image_path
    ? [{ url: p.image_path, width: 1200, height: 1200, alt: p.name }]
    : undefined;
  return {
    metadataBase: new URL(base),
    title: `${p.name} — laundriroom shop`,
    description: desc,
    openGraph: {
      type: "website",
      url: `${base}/shop/${p.id}`,
      title: `${p.name} — laundriroom`,
      description: desc,
      images: image,
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title: `${p.name} — laundriroom`,
      description: desc,
      images: p.image_path ? [p.image_path] : undefined,
    },
  };
}

export default async function ShopItemPage({
  params, searchParams,
}: { params: { id: string }; searchParams: { paid?: string } }) {
  const p = await load(params.id);
  if (!p) notFound();

  const viewer = await getProfile();
  const isStaff = !!viewer && viewer.role !== "customer";
  const paid = searchParams.paid === "1";
  const shareUrl = `${siteUrl()}/shop/${p.id}`;

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <div className="flex items-center justify-between">
        <Link href="/" aria-label="laundriroom home"><Logo /></Link>
        <Link href="/customer/purchases" className="text-sm text-slate hover:text-ink">My purchases</Link>
      </div>

      {paid && (
        <div className="mt-6 rounded-card border border-teal/30 bg-teal/10 p-4 text-sm text-ink">
          <strong>Payment received.</strong> Thank you! We&apos;ll be in touch to arrange pickup or delivery.
          A receipt is on its way to your email.
        </div>
      )}

      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        <Gallery images={p.image_paths?.length ? p.image_paths : (p.image_path ? [p.image_path] : [])} name={p.name} />

        <div className="flex flex-col">
          <div className="flex items-start justify-between gap-3">
            <h1 className="font-display text-2xl text-ink">{p.name}</h1>
            <ShareButton url={shareUrl} title={`${p.name} — laundriroom`}
              text={`${p.name} on laundriroom`}
              label="Share"
              className="btn-ghost inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs" />
          </div>
          <p className="mt-1 font-display text-3xl text-ink">{p.sizes.length ? `from ${money(p.price)}` : money(p.price)}</p>
          {p.description && <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-ink/80">{p.description}</p>}

          <div className="mt-6">
            {isStaff ? (
              <p className="rounded-card border border-ink/10 bg-white p-4 text-sm text-slate">
                You&apos;re signed in with a staff account. Customers see a <strong>Buy now</strong> button here.
              </p>
            ) : (
              <BuyBox productId={p.id} price={p.price} sizes={p.sizes} colors={p.colors} signedIn={viewer?.role === "customer"} />
            )}
          </div>

          <p className="mt-6 text-xs text-slate">
            Sold by laundriroom. After payment we&apos;ll arrange pickup or delivery with you directly.
          </p>
        </div>
      </div>
    </main>
  );
}
