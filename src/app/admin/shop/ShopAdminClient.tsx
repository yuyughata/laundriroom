"use client";

import { useRef, useState, useTransition } from "react";
import { money } from "@/lib/format";
import { createClient as createBrowser } from "@/lib/supabase/client";
import {
  saveShopProduct, toggleShopProduct, deleteShopProduct, markShopOrderFulfilled,
} from "@/lib/shopActions";

export type ShopProduct = {
  id: string; name: string; description: string | null; price: number;
  image_path: string | null; active: boolean;
};

export type ShopSale = {
  id: string; code: string | null; product_name: string; qty: number; amount: number;
  status: string; paid_at: string | null; created_at: string;
  customer_name: string | null; customer_phone: string | null; customer_email: string | null;
};

const MAX_W = 1200;
const MAX_BYTES = 5 * 1024 * 1024;

async function shrink(file: File): Promise<Blob> {
  if (file.type === "image/gif") return file;
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file;
  if (bmp.width <= MAX_W && file.size <= 1.2 * 1024 * 1024) return file;
  const scale = Math.min(1, MAX_W / bmp.width);
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const type = file.type === "image/png" ? "image/png" : "image/jpeg";
  return await new Promise((res) => c.toBlob((b) => res(b ?? file), type, 0.86));
}

/** Upload a product photo to the public shop-images bucket; returns its URL. */
function ProductImage({ url, onChange }: { url: string | null; onChange: (url: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function upload(file: File) {
    setErr(null);
    if (!file.type.startsWith("image/")) { setErr("Choose an image (JPG, PNG, WebP or GIF)."); return; }
    setBusy(true);
    try {
      const blob = await shrink(file);
      if (blob.size > MAX_BYTES) { setErr("That image is over 5 MB. Choose a smaller one."); return; }
      const ext = blob.type === "image/png" ? "png" : blob.type === "image/gif" ? "gif" : blob.type === "image/webp" ? "webp" : "jpg";
      const path = `products/${crypto.randomUUID()}.${ext}`;
      const sb = createBrowser();
      const { error } = await sb.storage.from("shop-images").upload(path, blob, { contentType: blob.type, upsert: false });
      if (error) { setErr(`Upload failed: ${error.message}`); return; }
      onChange(sb.storage.from("shop-images").getPublicUrl(path).data.publicUrl);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="flex items-center gap-3">
      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-card border border-ink/10 bg-ivory">
        {url
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={url} alt="" className="h-full w-full object-cover" />
          : <div className="flex h-full w-full items-center justify-center text-[10px] text-slate">No photo</div>}
      </div>
      <input type="hidden" name="image_path" value={url ?? ""} />
      <div className="space-y-1">
        <div className="flex gap-2">
          <button type="button" className="btn-ghost px-3 py-1.5 text-xs" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? "Uploading…" : url ? "Replace photo" : "Upload photo"}
          </button>
          {url && <button type="button" className="btn-ghost px-3 py-1.5 text-xs text-danger" onClick={() => onChange(null)}>Remove</button>}
        </div>
        {err && <p className="text-xs text-danger">{err}</p>}
      </div>
      <input ref={input} type="file" accept="image/*" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
    </div>
  );
}

function ProductForm({ product, onDone, onCancel }: {
  product?: ShopProduct; onDone: () => void; onCancel: () => void;
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(product?.image_path ?? null);

  return (
    <form className="card max-w-lg space-y-3 p-5" action={(fd) => start(async () => {
      setErr(null);
      const r = await saveShopProduct(fd);
      if ("error" in r) setErr(r.error); else onDone();
    })}>
      <p className="font-medium text-ink">{product ? "Edit product" : "New product"}</p>
      {product && <input type="hidden" name="id" value={product.id} />}
      <ProductImage url={image} onChange={setImage} />
      <input className="field" name="name" placeholder="Name (e.g. Mesh laundry bag)" defaultValue={product?.name ?? ""} />
      <textarea className="field min-h-[72px]" name="description" placeholder="Description (optional)" defaultValue={product?.description ?? ""} />
      <input className="field" name="price" inputMode="numeric" placeholder="Price (₦)"
        defaultValue={product ? String(product.price) : ""} />
      {err && <p className="text-xs text-danger">{err}</p>}
      <div className="flex gap-2">
        <button className="btn-primary text-sm" disabled={pending}>Save</button>
        <button type="button" className="btn-ghost text-sm" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function ShopManager({ products }: { products: ShopProduct[] }) {
  const [adding, setAdding] = useState(false);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg text-ink">Products</h2>
          <p className="mt-1 max-w-xl text-sm text-slate">
            Accessories the platform sells. They appear on every laundry&apos;s public page. Customers buy and
            pay online; you&apos;ll be emailed to arrange pickup or delivery.
          </p>
        </div>
        {!adding && <button className="btn-primary text-sm" onClick={() => setAdding(true)}>Add product</button>}
      </div>

      {adding && <div className="mt-4"><ProductForm onDone={() => setAdding(false)} onCancel={() => setAdding(false)} /></div>}

      {products.length === 0 ? (
        <p className="mt-4 rounded-card border border-ink/10 bg-white p-5 text-sm text-slate">
          No products yet. Add one to start selling on every laundry&apos;s page.
        </p>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {products.map((p) => <ProductCard key={p.id} product={p} />)}
        </div>
      )}
    </div>
  );
}

function ProductCard({ product }: { product: ShopProduct }) {
  const [edit, setEdit] = useState(false);
  const [pending, start] = useTransition();

  if (edit) return <ProductForm product={product} onDone={() => setEdit(false)} onCancel={() => setEdit(false)} />;

  return (
    <div className={`card p-4 ${!product.active ? "opacity-60" : ""}`}>
      <div className="flex items-start gap-3">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-card border border-ink/10 bg-ivory">
          {product.image_path
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={product.image_path} alt="" className="h-full w-full object-cover" />
            : <div className="flex h-full w-full items-center justify-center text-[10px] text-slate">No photo</div>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="font-medium text-ink">{product.name}</p>
            <p className="font-display text-lg text-ink">{money(product.price)}</p>
          </div>
          {product.description && <p className="mt-0.5 line-clamp-2 text-xs text-slate">{product.description}</p>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setEdit(true)}>Edit</button>
        <button className={product.active ? "chip-ok" : "chip-muted"} disabled={pending}
          onClick={() => start(async () => { await toggleShopProduct(product.id, !product.active); })}>
          {product.active ? "Visible" : "Hidden"}
        </button>
        <button className="btn-ghost border-danger/30 px-3 py-1.5 text-xs text-danger" disabled={pending}
          onClick={() => { if (confirm(`Delete "${product.name}"?`)) start(async () => { await deleteShopProduct(product.id); }); }}>
          Delete
        </button>
      </div>
    </div>
  );
}

export function SalesList({ sales }: { sales: ShopSale[] }) {
  if (sales.length === 0) {
    return (
      <p className="mt-4 rounded-card border border-ink/10 bg-white p-5 text-sm text-slate">
        No sales yet. Paid purchases will appear here for you to arrange pickup or delivery.
      </p>
    );
  }
  return (
    <div className="table-scroll mt-4">
      <table className="min-w-[760px] w-full text-sm">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-slate">
            <th className="px-3 py-2">Ref</th>
            <th className="px-3 py-2">Item</th>
            <th className="px-3 py-2">Qty</th>
            <th className="px-3 py-2">Total</th>
            <th className="px-3 py-2">Customer</th>
            <th className="px-3 py-2">Status</th>
            <th className="px-3 py-2"></th>
          </tr>
        </thead>
        <tbody>
          {sales.map((s) => <SaleRow key={s.id} sale={s} />)}
        </tbody>
      </table>
    </div>
  );
}

function SaleRow({ sale }: { sale: ShopSale }) {
  const [pending, start] = useTransition();
  const fulfilled = sale.status === "fulfilled";
  return (
    <tr className="border-t border-ink/10 align-top">
      <td className="px-3 py-3 font-mono text-xs text-ink">{sale.code ?? "—"}</td>
      <td className="px-3 py-3 text-ink">{sale.product_name}</td>
      <td className="px-3 py-3 text-slate">{sale.qty}</td>
      <td className="px-3 py-3 font-medium text-ink">{money(sale.amount)}</td>
      <td className="px-3 py-3 text-slate">
        <div className="text-ink">{sale.customer_name ?? "—"}</div>
        {sale.customer_phone && <a href={`tel:${sale.customer_phone}`} className="block text-xs text-slate hover:text-ink">{sale.customer_phone}</a>}
        {sale.customer_email && <a href={`mailto:${sale.customer_email}`} className="block text-xs text-slate hover:text-ink">{sale.customer_email}</a>}
      </td>
      <td className="px-3 py-3">
        <span className={fulfilled ? "chip-ok" : "chip-muted"}>{fulfilled ? "Fulfilled" : "Paid"}</span>
      </td>
      <td className="px-3 py-3">
        <button className="btn-ghost px-3 py-1.5 text-xs" disabled={pending}
          onClick={() => start(async () => { await markShopOrderFulfilled(sale.id, !fulfilled); })}>
          {fulfilled ? "Mark unfulfilled" : "Mark fulfilled"}
        </button>
      </td>
    </tr>
  );
}
