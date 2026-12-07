"use client";

import { useState, useTransition } from "react";
import { setExpressRate } from "../actions";

/**
 * Vendor → My page: set this laundry's own express surcharge (0068). Blank
 * uses laundriroom's default rate; the vendor keeps whatever express brings in.
 */
export function ExpressRate({ rate, platformDefault }: { rate: number | null; platformDefault: number }) {
  // `rate`/`platformDefault` are fractions (0.20). Show whole percentages.
  const [val, setVal] = useState(rate == null ? "" : String(Math.round(rate * 1000) / 10));
  const [saved, setSaved] = useState<number | null>(rate);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  const defaultPct = Math.round(platformDefault * 1000) / 10;
  const usingDefault = saved == null;

  const save = (clear: boolean) => {
    setErr(null); setOk(false);
    const pct = clear ? null : Number(val);
    if (!clear && (val.trim() === "" || !Number.isFinite(pct as number))) {
      setErr("Enter a number, or Use default."); return;
    }
    start(async () => {
      const r = await setExpressRate(pct);
      if (r?.error) { setErr(r.error); return; }
      setSaved(pct == null ? null : (pct as number) / 100);
      if (clear) setVal("");
      setOk(true);
    });
  };

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <input
            type="number" inputMode="decimal" min={0} max={100} step="0.1"
            value={val} placeholder={String(defaultPct)}
            onChange={(e) => { setVal(e.target.value); setOk(false); }}
            className="w-28 rounded-card border border-ink/15 bg-white px-3 py-2 pr-7 text-sm text-ink"
            aria-label="Express rate (%)" disabled={pending} />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate">%</span>
        </div>
        <button type="button" className="btn-primary text-sm" disabled={pending} onClick={() => save(false)}>
          Save rate
        </button>
        {!usingDefault && (
          <button type="button" className="btn-ghost text-sm" disabled={pending} onClick={() => save(true)}>
            Use default
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-slate">
        {usingDefault
          ? <>Using laundriroom&apos;s default of <strong className="text-ink">{defaultPct}%</strong>. Set your own to override it.</>
          : <>Your express rate is <strong className="text-ink">{Math.round((saved as number) * 1000) / 10}%</strong>. Clear it to use the {defaultPct}% default.</>}
        {" "}It&apos;s added on top for the customer on express orders, and paid to you.
      </p>
      {err && <p className="mt-1 text-xs text-danger">{err}</p>}
      {ok && !err && <p className="mt-1 text-xs text-teal">Saved.</p>}
    </div>
  );
}
