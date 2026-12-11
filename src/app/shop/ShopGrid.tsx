"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { money } from "@/lib/format";

export type ShopCard = {
  id: string; name: string; description: string | null; price: number;
  image_path: string | null; hasSizes: boolean;
};

/**
 * The public storefront grid. A search box filters by name/description so the
 * catalogue stays easy to browse as it grows; products are shown in a
 * responsive card grid (2 → 3 → 4 columns).
 */
export function ShopGrid({ products }: { products: ShopCard[] }) {
  const [q, setQ] = useState("");

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return products;
    return products.filter((p) =>
      p.name.toLowerCase().includes(term) || (p.description ?? "").toLowerCase().includes(term));
  }, [q, products]);

  return (
    <div>
      {products.length > 6 && (
        <div className="mt-6">
          <input
            className="field w-full sm:max-w-sm"
            placeholder="Search the marketplace…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search products"
          />
        </div>
      )}

      {shown.length === 0 ? (
        <p className="mt-8 rounded-card border border-ink/10 bg-white p-6 text-sm text-slate">
          {products.length === 0
            ? "No products yet. Check back soon."
            : `No products match “${q}”.`}
        </p>
      ) : (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 sm:gap-4">
          {shown.map((p) => (
            <Link key={p.id} href={`/shop/${p.id}`}
              className="group flex flex-col overflow-hidden rounded-card border border-ink/10 bg-white transition hover:border-ink/25 hover:shadow-sm">
              <div className="aspect-square w-full overflow-hidden bg-ivory">
                {p.image_path
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={p.image_path} alt={p.name} className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
                  : <div className="flex h-full w-full items-center justify-center text-xs text-slate">No photo</div>}
              </div>
              <div className="flex flex-1 flex-col p-3">
                <p className="line-clamp-2 text-sm font-medium text-ink">{p.name}</p>
                <p className="mt-auto pt-1 font-display text-ink">{p.hasSizes ? `from ${money(p.price)}` : money(p.price)}</p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
