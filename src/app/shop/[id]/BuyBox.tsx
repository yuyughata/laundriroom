"use client";

import { useState, useTransition } from "react";
import { money } from "@/lib/format";
import { buyNow } from "../actions";

type ShopSize = { label: string; price: number };

/**
 * Size + colour selectors, quantity picker and Buy Now. When the product has
 * sizes the chosen size sets the unit price; colours are selectable tags. The
 * price is resolved again on the server so it can't be spoofed. Signed-out
 * buyers are sent to sign in and back.
 */
export function BuyBox({ productId, price, sizes, colors, signedIn }: {
  productId: string; price: number; sizes: ShopSize[]; colors: string[]; signedIn: boolean;
}) {
  const [qty, setQty] = useState(1);
  const [size, setSize] = useState<ShopSize | null>(sizes.length === 1 ? sizes[0] : null);
  const [color, setColor] = useState<string | null>(colors.length === 1 ? colors[0] : null);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  const unit = size ? size.price : price;

  return (
    <div className="space-y-4">
      {sizes.length > 0 && (
        <div>
          <span className="text-sm text-slate">Size</span>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {sizes.map((s) => {
              const on = size?.label === s.label;
              return (
                <button key={s.label} type="button"
                  onClick={() => setSize(s)}
                  className={`rounded-pill border px-3 py-1.5 text-sm ${on ? "border-ink bg-ink text-ivory" : "border-ink/20 text-ink hover:border-ink/50"}`}>
                  {s.label} · {money(s.price)}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {colors.length > 0 && (
        <div>
          <span className="text-sm text-slate">Colour</span>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {colors.map((c) => {
              const on = color === c;
              return (
                <button key={c} type="button"
                  onClick={() => setColor(c)}
                  className={`rounded-pill border px-3 py-1.5 text-sm ${on ? "border-ink bg-ink text-ivory" : "border-ink/20 text-ink hover:border-ink/50"}`}>
                  {c}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-center gap-3">
        <span className="text-sm text-slate">Quantity</span>
        <div className="flex items-center rounded-pill border border-ink/15">
          <button type="button" className="px-3 py-1.5 text-lg leading-none text-ink disabled:opacity-40"
            disabled={qty <= 1 || pending} onClick={() => setQty((n) => Math.max(1, n - 1))}>−</button>
          <span className="w-10 text-center text-sm font-medium text-ink">{qty}</span>
          <button type="button" className="px-3 py-1.5 text-lg leading-none text-ink disabled:opacity-40"
            disabled={qty >= 99 || pending} onClick={() => setQty((n) => Math.min(99, n + 1))}>+</button>
        </div>
      </div>

      <button className="btn-accent w-full sm:w-auto sm:px-10" disabled={pending}
        onClick={() => start(async () => {
          setErr(null);
          if (sizes.length > 0 && !size) { setErr("Choose a size."); return; }
          if (colors.length > 0 && !color) { setErr("Choose a colour."); return; }
          const r = await buyNow(productId, qty, size?.label ?? null, color);
          if (r && "error" in r) setErr(r.error);
        })}>
        {pending ? "Starting…" : `Buy now · ${money(unit * qty)}`}
      </button>

      {!signedIn && <p className="text-xs text-slate">You&apos;ll sign in first, then come straight back to pay.</p>}
      {err && <p className="text-sm text-danger">{err}</p>}
    </div>
  );
}
