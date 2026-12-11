"use client";

import { useRef, useState, useTransition } from "react";
import { money } from "@/lib/format";
import { createClient as createBrowser } from "@/lib/supabase/client";
import {
  saveShopProduct, toggleShopProduct, deleteShopProduct, markShopOrderFulfilled,
} from "@/lib/shopActions";

export type ShopSize = { label: string; price: number };
export type ShopProduct = {
  id: string; name: string; description: string | null; price: number;
  image_path: string | null; image_paths: string[]; active: boolean;
  sizes: ShopSize[]; colors: string[];
};

export type ShopSale = {
  id: string; code: string | null; product_name: string; qty: number; amount: number;
  size_label: string | null; color: string | null;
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

const MAX_PHOTOS = 8;

async function uploadOne(file: File): Promise<string> {
  const blob = await shrink(file);
  if (blob.size > MAX_BYTES) throw new Error(`"${file.name}" is over 5 MB.`);
  const ext = blob.type === "image/png" ? "png" : blob.type === "image/gif" ? "gif" : blob.type === "image/webp" ? "webp" : "jpg";
  const path = `products/${crypto.randomUUID()}.${ext}`;
  const sb = createBrowser();
  const { error } = await sb.storage.from("shop-images").upload(path, blob, { contentType: blob.type, upsert: false });
  if (error) throw new Error(error.message);
  return sb.storage.from("shop-images").getPublicUrl(path).data.publicUrl;
}

/**
 * Upload up to MAX_PHOTOS product photos to the public shop-images bucket.
 * The first photo is the cover. Photos can be removed; the list submits as a
 * JSON array in a hidden input (image_paths).
 */
function ProductImages({ urls, onChange }: { urls: string[]; onChange: (urls: string[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function add(files: FileList) {
    setErr(null);
    const room = MAX_PHOTOS - urls.length;
    if (room <= 0) { setErr(`You can add up to ${MAX_PHOTOS} photos.`); return; }
    const picked = Array.from(files).filter((f) => f.type.startsWith("image/")).slice(0, room);
    if (picked.length === 0) { setErr("Choose images (JPG, PNG, WebP or GIF)."); return; }
    setBusy(true);
    try {
      const added: string[] = [];
      for (const f of picked) {
        try { added.push(await uploadOne(f)); }
        catch (e) { setErr(e instanceof Error ? e.message : "Upload failed."); }
      }
      if (added.length) onChange([...urls, ...added]);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const remove = (i: number) => onChange(urls.filter((_, j) => j !== i));
  const makeCover = (i: number) => onChange([urls[i], ...urls.filter((_, j) => j !== i)]);

  return (
    <div>
      <input type="hidden" name="image_paths" value={JSON.stringify(urls)} />
      <div className="flex flex-wrap gap-2">
        {urls.map((u, i) => (
          <div key={u} className="relative h-20 w-20 overflow-hidden rounded-card border border-ink/10 bg-ivory">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={u} alt="" className="h-full w-full object-cover" />
            {i === 0 && <span className="absolute left-0 top-0 bg-ink/80 px-1 text-[9px] text-ivory">Cover</span>}
            <button type="button" onClick={() => remove(i)}
              className="absolute right-0 top-0 bg-ink/80 px-1 text-[11px] leading-tight text-ivory" aria-label="Remove photo">×</button>
            {i !== 0 && (
              <button type="button" onClick={() => makeCover(i)}
                className="absolute inset-x-0 bottom-0 bg-ink/70 py-0.5 text-[9px] text-ivory">Make cover</button>
            )}
          </div>
        ))}
        {urls.length < MAX_PHOTOS && (
          <button type="button" onClick={() => input.current?.click()} disabled={busy}
            className="flex h-20 w-20 flex-col items-center justify-center rounded-card border border-dashed border-ink/25 text-[11px] text-slate hover:border-ink/50">
            {busy ? "Uploading…" : <>+ Add<br />photo</>}
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-slate">First photo is the cover. Up to {MAX_PHOTOS} photos.</p>
      {err && <p className="text-xs text-danger">{err}</p>}
      <input ref={input} type="file" accept="image/*" multiple className="hidden"
        onChange={(e) => { if (e.target.files?.length) add(e.target.files); }} />
    </div>
  );
}

/**
 * Size variants (0071): rows of { label, price }. When a product has sizes the
 * chosen size sets the price at checkout; the base price stays the "from" price.
 */
function SizesEditor({ sizes, onChange }: { sizes: ShopSize[]; onChange: (s: ShopSize[]) => void }) {
  const set = (i: number, patch: Partial<ShopSize>) => onChange(sizes.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <div>
      <input type="hidden" name="sizes" value={JSON.stringify(sizes.filter((s) => s.label.trim() && s.price > 0))} />
      <p className="text-sm font-medium text-ink">Sizes <span className="font-normal text-slate">(optional)</span></p>
      <p className="text-xs text-slate">Add a size and its own price. The customer picks one when buying.</p>
      {sizes.length > 0 && (
        <div className="mt-2 space-y-2">
          {sizes.map((s, i) => (
            <div key={i} className="flex items-center gap-2">
              <input className="field flex-1" placeholder="Size (e.g. Large)" value={s.label}
                onChange={(e) => set(i, { label: e.target.value })} />
              <input className="field w-28" inputMode="numeric" placeholder="Price (₦)"
                value={s.price ? String(s.price) : ""}
                onChange={(e) => set(i, { price: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
              <button type="button" className="btn-ghost px-2 py-1.5 text-xs text-danger"
                onClick={() => onChange(sizes.filter((_, j) => j !== i))} aria-label="Remove size">×</button>
            </div>
          ))}
        </div>
      )}
      <button type="button" className="btn-ghost mt-2 px-3 py-1.5 text-xs"
        onClick={() => onChange([...sizes, { label: "", price: 0 }])}>+ Add size</button>
    </div>
  );
}

/** Colour tags (0071): a list of names the customer taps when buying. */
function ColorsEditor({ colors, onChange }: { colors: string[]; onChange: (c: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !colors.some((c) => c.toLowerCase() === v.toLowerCase())) onChange([...colors, v.slice(0, 40)]);
    setDraft("");
  };
  return (
    <div>
      <input type="hidden" name="colors" value={JSON.stringify(colors)} />
      <p className="text-sm font-medium text-ink">Colours <span className="font-normal text-slate">(optional)</span></p>
      <p className="text-xs text-slate">Add colour tags the customer can tap when buying.</p>
      {colors.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {colors.map((c, i) => (
            <span key={c} className="inline-flex items-center gap-1 rounded-full border border-ink/15 bg-ivory px-3 py-1 text-xs text-ink">
              {c}
              <button type="button" className="text-slate hover:text-danger"
                onClick={() => onChange(colors.filter((_, j) => j !== i))} aria-label={`Remove ${c}`}>×</button>
            </span>
          ))}
        </div>
      )}
      <div className="mt-2 flex items-center gap-2">
        <input className="field flex-1" placeholder="Colour (e.g. Navy)" value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={add}>+ Add colour</button>
      </div>
    </div>
  );
}

function ProductForm({ product, onDone, onCancel }: {
  product?: ShopProduct; onDone: () => void; onCancel: () => void;
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [images, setImages] = useState<string[]>(
    product?.image_paths?.length ? product.image_paths : (product?.image_path ? [product.image_path] : []),
  );
  const [sizes, setSizes] = useState<ShopSize[]>(product?.sizes ?? []);
  const [colors, setColors] = useState<string[]>(product?.colors ?? []);

  return (
    <form className="card max-w-lg space-y-3 p-5" action={(fd) => start(async () => {
      setErr(null);
      const r = await saveShopProduct(fd);
      if ("error" in r) setErr(r.error); else onDone();
    })}>
      <p className="font-medium text-ink">{product ? "Edit product" : "New product"}</p>
      {product && <input type="hidden" name="id" value={product.id} />}
      <ProductImages urls={images} onChange={setImages} />
      <input className="field" name="name" placeholder="Name (e.g. Mesh laundry bag)" defaultValue={product?.name ?? ""} />
      <textarea className="field min-h-[72px]" name="description" placeholder="Description (optional)" defaultValue={product?.description ?? ""} />
      <input className="field" name="price" inputMode="numeric"
        placeholder={sizes.length ? "Base price (₦) — shown as “from”" : "Price (₦)"}
        defaultValue={product ? String(product.price) : ""} />
      <SizesEditor sizes={sizes} onChange={setSizes} />
      <ColorsEditor colors={colors} onChange={setColors} />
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
            <p className="font-display text-lg text-ink">{product.sizes.length ? `from ${money(product.price)}` : money(product.price)}</p>
          </div>
          {product.description && <p className="mt-0.5 line-clamp-2 text-xs text-slate">{product.description}</p>}
          {(product.sizes.length > 0 || product.colors.length > 0) && (
            <p className="mt-1 text-xs text-slate">
              {product.sizes.length > 0 && `${product.sizes.length} size${product.sizes.length > 1 ? "s" : ""}`}
              {product.sizes.length > 0 && product.colors.length > 0 && " · "}
              {product.colors.length > 0 && product.colors.join(", ")}
            </p>
          )}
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
      <td className="px-3 py-3 text-ink">
        {sale.product_name}
        {(sale.size_label || sale.color) && (
          <div className="text-xs text-slate">{[sale.size_label, sale.color].filter(Boolean).join(" · ")}</div>
        )}
      </td>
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
