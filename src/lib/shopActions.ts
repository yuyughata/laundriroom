"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";

/**
 * Platform shop (0069), managed by platform admins at Admin → Shop. Products are
 * the platform's own accessories; the money is the platform's (no vendor payout).
 * The database (shop_products / shop_orders RLS) is the real guard; these checks
 * give clear messages and run writes with the admin's own session.
 */

type Result = { ok: true } | { error: string };

async function requireAdmin(): Promise<{ ok: true } | { error: string }> {
  const profile = await getProfile();
  if (!profile) return { error: "Please sign in again." };
  if (profile.role !== "platform_admin") return { error: "Only a platform admin can manage the shop." };
  return { ok: true };
}

type ProductFields = {
  name: string; description: string | null; price: number;
  image_path: string | null; image_paths: string[];
  sizes: { label: string; price: number }[]; colors: string[];
};

function readProduct(fd: FormData): { error: string } | { fields: ProductFields } {
  const name = String(fd.get("name") || "").trim();
  const description = String(fd.get("description") || "").trim() || null;
  const price = Math.max(0, Math.round(Number(fd.get("price") || 0)));
  // A JSON array of photo URLs; the first is the cover (mirrored to image_path).
  let image_paths: string[] = [];
  try {
    const arr = JSON.parse(String(fd.get("image_paths") || "[]"));
    if (Array.isArray(arr)) image_paths = arr.filter((x) => typeof x === "string" && x).slice(0, 8);
  } catch { /* keep empty */ }
  const image_path = image_paths[0] ?? null;
  // Size variants (0071): [{label, price}] — label unique, price > 0.
  const sizes: { label: string; price: number }[] = [];
  try {
    const arr = JSON.parse(String(fd.get("sizes") || "[]"));
    if (Array.isArray(arr)) {
      for (const s of arr) {
        const label = String(s?.label || "").trim();
        const p = Math.max(0, Math.round(Number(s?.price || 0)));
        if (label && p > 0 && !sizes.some((x) => x.label.toLowerCase() === label.toLowerCase())) {
          sizes.push({ label: label.slice(0, 40), price: p });
        }
      }
    }
  } catch { /* keep empty */ }
  // Colour tags (0071): a list of names, de-duped.
  const colors: string[] = [];
  try {
    const arr = JSON.parse(String(fd.get("colors") || "[]"));
    if (Array.isArray(arr)) {
      for (const c of arr) {
        const v = String(c || "").trim();
        if (v && !colors.some((x) => x.toLowerCase() === v.toLowerCase())) colors.push(v.slice(0, 40));
      }
    }
  } catch { /* keep empty */ }
  if (!name) return { error: "Enter a product name." };
  if (name.length > 120) return { error: "Keep the name under 120 characters." };
  if (!(price > 0)) return { error: "Enter a price greater than ₦0." };
  return { fields: { name, description, price, image_path, image_paths, sizes: sizes.slice(0, 20), colors: colors.slice(0, 20) } };
}

export async function saveShopProduct(formData: FormData): Promise<Result> {
  const who = await requireAdmin();
  if ("error" in who) return who;
  const parsed = readProduct(formData);
  if ("error" in parsed) return { error: parsed.error };

  const supabase = createClient();
  const id = String(formData.get("id") || "");
  const { error } = id
    ? await supabase.from("shop_products").update({ ...parsed.fields, updated_at: new Date().toISOString() } as never).eq("id", id)
    : await supabase.from("shop_products").insert({ ...parsed.fields, active: true } as never);
  if (error) return { error: error.message };
  revalidatePath("/admin/shop");
  return { ok: true };
}

export async function toggleShopProduct(id: string, active: boolean): Promise<Result> {
  const who = await requireAdmin();
  if ("error" in who) return who;
  const supabase = createClient();
  const { error } = await supabase.from("shop_products")
    .update({ active, updated_at: new Date().toISOString() } as never).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/admin/shop");
  return { ok: true };
}

export async function deleteShopProduct(id: string): Promise<Result> {
  const who = await requireAdmin();
  if ("error" in who) return who;
  const supabase = createClient();
  const { error } = await supabase.from("shop_products").delete().eq("id", id);
  if (error) {
    // A product referenced by a past sale can't be hard-deleted — hide it instead.
    await supabase.from("shop_products").update({ active: false } as never).eq("id", id);
    revalidatePath("/admin/shop");
    return { error: "This product has sales on record, so it was hidden instead of deleted." };
  }
  revalidatePath("/admin/shop");
  return { ok: true };
}

/** Mark a paid purchase as fulfilled (picked up / delivered). */
export async function markShopOrderFulfilled(id: string, fulfilled: boolean): Promise<Result> {
  const who = await requireAdmin();
  if ("error" in who) return who;
  const supabase = createClient();
  const { error } = await supabase.from("shop_orders").update({
    status: fulfilled ? "fulfilled" : "paid",
    fulfilled_at: fulfilled ? new Date().toISOString() : null,
  } as never).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/admin/shop");
  return { ok: true };
}
