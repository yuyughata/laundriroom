import Link from "next/link";
import { VendorShell } from "@/components/shells/VendorShell";
import { getVendorContext } from "@/lib/vendor";
import { createClient } from "@/lib/supabase/server";
import { NewRequestForm, RequestRow } from "../requests/RequestsClient";
import { ItemsManager, NewItemForm, type ManagedItem } from "./ItemsManager";
import { ExtrasManager } from "./ExtrasManager";
import { ServicesManager } from "./ServicesManager";
import { ExpressRate } from "../profile/ExpressRate";
import { resolveServices, type VendorServiceRow } from "@/lib/vendorServices";
import type { ItemTypeRequest, ServiceType, ServiceExtra } from "@/lib/database.types";

export const dynamic = "force-dynamic";

type Tab = "requests" | "manage" | "extras" | "services";

const TABS: Record<string, Tab> = { manage: "manage", extras: "extras", services: "services" };

export default async function ItemsPage({ searchParams }: { searchParams: { tab?: string } }) {
  const ctx = await getVendorContext();
  const tab: Tab = TABS[searchParams.tab ?? ""] ?? "requests";
  const supabase = createClient();

  const [{ data: reqData }, { data: priceData }, { data: extraData }, { data: svcData }, { data: vendorRow }, { data: settingsRow }] = await Promise.all([
    supabase.from("item_type_requests").select("*").eq("vendor_id", ctx.vendorId).order("created_at", { ascending: false }),
    supabase.from("price_list")
      .select("id, item_type_id, service, price, active, item_types(name, vendor_id)")
      .eq("vendor_id", ctx.vendorId).eq("active", true),
    supabase.from("service_extras").select("*").eq("vendor_id", ctx.vendorId).order("created_at"),
    supabase.from("vendor_services").select("service, enabled, label").eq("vendor_id", ctx.vendorId),
    supabase.from("vendors").select("express_pct").eq("id", ctx.vendorId).maybeSingle(),
    supabase.from("platform_settings").select("express_pct").eq("id", true).maybeSingle(),
  ]);
  const extras = (extraData ?? []) as ServiceExtra[];
  const serviceConfig = resolveServices((svcData ?? []) as VendorServiceRow[]);
  const vendorExpressPct = (vendorRow as { express_pct: number | null } | null)?.express_pct ?? null;
  const platformExpressPct = Number((settingsRow as { express_pct: number } | null)?.express_pct ?? 0);

  const reqs = (reqData ?? []) as ItemTypeRequest[];
  const pending = reqs.filter((r) => r.status === "pending");
  const decided = reqs.filter((r) => r.status !== "pending");

  const items: ManagedItem[] = ((priceData ?? []) as unknown[])
    .map((r) => {
      const row = r as { id: string; item_type_id: string; service: ServiceType; price: number;
        item_types: { name: string; vendor_id: string | null } | { name: string; vendor_id: string | null }[] | null };
      const it = Array.isArray(row.item_types) ? row.item_types[0] : row.item_types;
      return {
        priceId: row.id,
        itemTypeId: row.item_type_id,
        name: it?.name ?? "Item",
        service: row.service,
        price: Number(row.price),
        vendorOwned: it?.vendor_id === ctx.vendorId,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.service.localeCompare(b.service));

  const tabCls = (t: Tab) =>
    `rounded-pill px-3 py-1.5 text-xs ${t === tab ? "bg-ink text-ivory" : "bg-white text-ink border border-ink/15 hover:bg-ink/5"}`;

  return (
    <VendorShell active="/vendor/items" vendorName={ctx.vendorName} isManager={ctx.isManager}
      staffName={ctx.profile.full_name} staffRole={ctx.roleLabel} branchName={ctx.branchName}>
      <h1 className="font-display text-2xl text-ink">Items</h1>
      <p className="mt-1 text-sm text-slate">
        Propose new items for approval, and manage the prices of the ones you offer.
      </p>

      <div className="mt-5 flex flex-wrap gap-2">
        <Link href="/vendor/items?tab=requests" className={tabCls("requests")}>Requests</Link>
        <Link href="/vendor/items?tab=manage" className={tabCls("manage")}>Items manager</Link>
        <Link href="/vendor/items?tab=extras" className={tabCls("extras")}>Premium extras</Link>
        <Link href="/vendor/items?tab=services" className={tabCls("services")}>Services</Link>
      </div>

      {tab === "services" ? (
        <div className="mt-6 max-w-3xl">
          {ctx.isManager ? (
            <>
              <ServicesManager vendorId={ctx.vendorId} config={serviceConfig} />
              <div className="card mt-6 p-5">
                <p className="font-medium text-ink">Express service rate</p>
                <p className="mt-1 text-sm text-slate">
                  Your surcharge for priority, faster-turnaround orders — a percentage of your item prices.
                  It&apos;s added on top for the customer when they choose Express, and it&apos;s{" "}
                  <strong className="text-ink">paid to you</strong> in full (laundriroom&apos;s commission still
                  applies the same on every order). Leave it blank to use laundriroom&apos;s default rate.
                </p>
                <ExpressRate rate={vendorExpressPct} platformDefault={platformExpressPct} />
              </div>
            </>
          ) : (
            <p className="mt-3 rounded-card bg-warn/10 px-4 py-3 text-sm text-warn">
              Only a business-wide manager can change your services.
            </p>
          )}
        </div>
      ) : tab === "extras" ? (
        <div className="mt-6 max-w-3xl">
          {ctx.isManager ? (
            <ExtrasManager extras={extras} />
          ) : (
            <p className="mt-3 rounded-card bg-warn/10 px-4 py-3 text-sm text-warn">
              Only a business-wide manager can set your premium extras.
            </p>
          )}
        </div>
      ) : tab === "requests" ? (
        <div className="mt-6">
          <div className="max-w-xl"><NewRequestForm vendorId={ctx.vendorId} /></div>
          <section className="mt-8">
            <h2 className="font-display text-lg text-ink">Pending</h2>
            {pending.length === 0 ? (
              <p className="mt-2 text-sm text-slate">Nothing waiting for approval.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {pending.map((r) => <RequestRow key={r.id} req={r} canDecide={ctx.isManager} />)}
              </div>
            )}
          </section>
          {decided.length > 0 && (
            <section className="mt-8">
              <h2 className="font-display text-lg text-ink">Decided</h2>
              <div className="mt-3 space-y-2">
                {decided.map((r) => <RequestRow key={r.id} req={r} canDecide={false} />)}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="mt-6 max-w-2xl">
          <h2 className="font-display text-lg text-ink">Your items &amp; prices</h2>
          {ctx.isManager ? (
            <>
              <p className="mt-1 text-sm text-slate">Add items, edit a price (or an item&rsquo;s name), or remove an item from your list. Changes apply across all your branches.</p>
              <div className="mt-4"><NewItemForm vendorId={ctx.vendorId} /></div>
              <ItemsManager items={items} vendorId={ctx.vendorId} />
            </>
          ) : (
            <p className="mt-3 rounded-card bg-warn/10 px-4 py-3 text-sm text-warn">
              Only a business-wide manager can edit items and prices. You can still propose new items under Requests.
            </p>
          )}
        </div>
      )}
    </VendorShell>
  );
}
