import Link from "next/link";
import { VendorShell } from "@/components/shells/VendorShell";
import { getVendorContext } from "@/lib/vendor";
import { createClient } from "@/lib/supabase/server";
import { vendorProfileUrl } from "@/lib/vendorProfile";
import { ShareKit } from "./ShareKit";
import { WashDryToggle } from "./WashDryToggle";
import { ExpressRate } from "./ExpressRate";
import { RenameBusiness } from "./RenameBusiness";
import { money } from "@/lib/format";

/**
 * Vendor → My page: the vendor's public profile link (created automatically
 * when the vendor was set up), ready to copy, send on WhatsApp or print as a
 * QR code — plus what the link has brought in so far.
 */
export default async function VendorProfileLink() {
  const ctx = await getVendorContext();
  const supabase = createClient();

  const [{ data: vendor }, { data: linkOrders }, { data: settings }] = await Promise.all([
    supabase.from("vendors").select("slug, status, kyc_verified, offers_wash_dry, express_pct").eq("id", ctx.vendorId).maybeSingle(),
    supabase.from("orders").select("customer_id, status").eq("vendor_id", ctx.vendorId).eq("via_vendor_link", true),
    supabase.from("platform_settings").select("wash_dry_price, wash_dry_min_items, express_pct").eq("id", true).maybeSingle(),
  ]);

  const v = vendor as { slug: string; status: string; kyc_verified: boolean; offers_wash_dry: boolean; express_pct: number | null } | null;
  const wd = (settings ?? { wash_dry_price: 0, wash_dry_min_items: 0, express_pct: 0 }) as { wash_dry_price: number; wash_dry_min_items: number; express_pct: number };
  const orders = (linkOrders ?? []) as { customer_id: string; status: string }[];
  const customers = new Set(orders.map((o) => o.customer_id)).size;
  const completed = orders.filter((o) => o.status === "closed").length;

  return (
    <VendorShell active="/vendor/profile" vendorName={ctx.vendorName} isManager={ctx.isManager}
      staffName={ctx.profile.full_name} staffRole={ctx.roleLabel} branchName={ctx.branchName}>
      <h1 className="font-display text-2xl text-ink">My page</h1>
      <p className="mt-1 max-w-2xl text-sm text-slate">
        Your own laundriroom page — your name, location, verified badge, prices, ratings and reviews — with an
        Order button that sends customers straight to you. Share the link with your customers.
      </p>

      {!v ? (
        <p className="mt-6 text-sm text-slate">Your page isn&apos;t ready yet. Please contact support.</p>
      ) : (
        <>
          {v.status !== "verified" && (
            <p className="mt-5 rounded-card bg-warn/10 px-4 py-3 text-sm text-warn">
              Your page is live, but customers can only place orders once laundriroom approves your laundry.
            </p>
          )}

          {ctx.isManager && (
            <div className="card mt-6 p-5">
              <p className="font-medium text-ink">Business name</p>
              <p className="mt-1 text-sm text-slate">
                This is the name customers see on your page, receipts and emails. Your page link
                stays the same when you rename, so links and QR codes you&apos;ve shared keep working.
              </p>
              <RenameBusiness name={ctx.vendorName} />
            </div>
          )}

          {ctx.isManager && (
            <div className="card mt-6 p-5">
              <p className="font-medium text-ink">Express service rate</p>
              <p className="mt-1 text-sm text-slate">
                Your surcharge for priority, faster-turnaround orders — a percentage of your item prices.
                It&apos;s added on top for the customer when they choose Express, and it&apos;s <strong className="text-ink">paid to you</strong> in
                full (laundriroom&apos;s commission still applies the same on every order). Leave it blank to use
                laundriroom&apos;s default rate.
              </p>
              <ExpressRate rate={v.express_pct} platformDefault={wd.express_pct} />
            </div>
          )}

          <div className="mt-6">
            <ShareKit url={vendorProfileUrl(v.slug)} vendorName={ctx.vendorName} />
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            {[
              ["Orders from your link", orders.length, "placed by customers who opened your page"],
              ["Customers", customers, "who ordered through your link"],
              ["Completed", completed, "of those orders"],
            ].map(([label, n, sub]) => (
              <div key={String(label)} className="card p-5">
                <p className="text-xs text-slate">{label}</p>
                <p className="mt-1 font-display text-3xl text-ink">{n}</p>
                <p className="text-xs text-slate">{sub}</p>
              </div>
            ))}
          </div>

          {ctx.isManager && wd.wash_dry_price > 0 && (
            <div className="card mt-6 p-5">
              <p className="font-medium text-ink">Wash &amp; dry only (bulk)</p>
              <p className="mt-1 text-sm text-slate">
                A flat-rate service for bulk, family-size loads — washed and dried only, no pressing or folding.
                Customers pay {money(Math.round(wd.wash_dry_price))}+ commission{wd.wash_dry_min_items > 0 ? <> for {wd.wash_dry_min_items}+ clothes</> : null}, and you&apos;re paid {money(wd.wash_dry_price)} in full.
                Offer it alongside your full wash, dry, press &amp; fold service, or leave it off.
              </p>
              <WashDryToggle on={v.offers_wash_dry} />
            </div>
          )}

          <div className="card mt-6 p-5 text-sm">
            <p className="font-medium text-ink">Make your page stronger</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-slate">
              {!v.kyc_verified && (
                <li>
                  Get the <strong className="text-ink">Verified business</strong> badge: upload your ID and CAC certificate at{" "}
                  <Link href="/vendor/verification" className="text-ink underline">Verification</Link>.
                </li>
              )}
              <li>Keep your prices up to date. Your page shows what customers pay — your price with laundriroom&apos;s commission added; you&apos;re paid your own price in full.</li>
              <li>Ask happy customers to rate their order in the app; ratings and reviews appear on your page.</li>
            </ul>
            <p className="mt-3 text-xs text-slate">
              Your link name (the web address of your page) was created from your laundry&apos;s name and stays the
              same even when you rename your business, so links you&apos;ve shared keep working. To change the link
              itself, contact laundriroom support.
            </p>
          </div>
        </>
      )}
    </VendorShell>
  );
}
