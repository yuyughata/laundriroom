"use server";

import { redirect } from "next/navigation";
import { createClient, createServiceClient } from "@/lib/supabase/server";

/**
 * Buy a platform shop item (0069). Creates a pending shop_orders row (price +
 * the chosen size/colour snapshotted server-side by the place_shop_order RPC,
 * 0071), then hands off to the create-payment edge function and redirects to
 * the provider's checkout; the webhook settles the purchase and emails the
 * customer + admins. With no payment keys, a dev simulator marks it paid so the
 * flow can be exercised.
 */
export async function buyNow(productId: string, qty: number, size?: string | null, color?: string | null) {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/shop/${productId}`);

  const q = Math.max(1, Math.min(99, Math.floor(Number(qty) || 1)));

  const { data: shopOrderId, error: rpcErr } = await supabase
    .rpc("place_shop_order" as never, { p_product: productId, p_qty: q, p_size: size ?? null, p_color: color ?? null } as never);
  if (rpcErr || !shopOrderId) {
    return { error: rpcErr?.message ?? "Sorry, this item is unavailable right now." };
  }
  const orderId = shopOrderId as string;

  // Production path: hand off to the payment edge function (returns a checkout URL).
  const fnUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/create-payment`;
  if (process.env.PAYSTACK_SECRET_KEY || process.env.FLUTTERWAVE_SECRET_KEY) {
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(fnUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${session?.access_token ?? ""}`,
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      },
      body: JSON.stringify({ shop_order_id: orderId, site_url: process.env.NEXT_PUBLIC_SITE_URL || "" }),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    if (res?.ok && json?.authorization_url) redirect(json.authorization_url as string);
    const reason = typeof json?.error === "string" ? json.error : null;
    if (!res) return { error: "We couldn't reach the payment service. Check your connection and try again." };
    if (res.status === 409 || res.status === 400) return { error: reason ?? "This item can't be bought right now." };
    return { error: reason ? `The payment provider said: ${reason}` : "We couldn't start the payment. Please try again in a moment." };
  }

  // Simulator: only when no payment provider is configured (local dev / staging).
  const simulate = process.env.NODE_ENV !== "production" || process.env.ALLOW_SIMULATED_PAYMENTS === "true";
  if (!simulate) return { error: "Online payment isn't set up yet. Please contact support." };
  const service = createServiceClient();
  if (!service) return { error: "Payments are not configured (add SUPABASE_SERVICE_ROLE_KEY to simulate)." };
  const { error } = await service.from("shop_orders").update({
    status: "paid", reference: `dev_${Date.now()}`, provider: "simulated", paid_at: new Date().toISOString(),
  } as never).eq("id", orderId);
  if (error) return { error: error.message };
  redirect(`/shop/${productId}?paid=1`);
}
