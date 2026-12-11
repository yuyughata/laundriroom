"use client";

import { useState, useTransition } from "react";
import { money } from "@/lib/format";
import { buyNow } from "../actions";

/** Quantity picker + Buy Now. Signed-out buyers are sent to sign in and back. */
export function BuyBox({ productId, price, signedIn }: { productId: string; price: number; signedIn: boolean }) {
  const [qty, setQty] = useState(1);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  return (
    <div className="space-y-3">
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
          const r = await buyNow(productId, qty);
          if (r && "error" in r) setErr(r.error);
        })}>
        {pending ? "Starting…" : `Buy now · ${money(price * qty)}`}
      </button>

      {!signedIn && <p className="text-xs text-slate">You&apos;ll sign in first, then come straight back to pay.</p>}
      {err && <p className="text-sm text-danger">{err}</p>}
    </div>
  );
}
