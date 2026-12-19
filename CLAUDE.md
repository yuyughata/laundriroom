# CLAUDE.md — orientation for Claude Code

This file gives Claude Code (and any contributor) the context to continue this
project. Read `README.md` and `docs/ARCHITECTURE.md` for the full picture.

## What this is

**laundriroom** — a two-sided laundry platform. Three surfaces on one backend:
customer PWA, vendor dashboard (tablet-first), admin dashboard (desktop-first).

**Stack:** Next.js 14 (App Router) · TypeScript · Tailwind · Supabase
(Postgres, Auth, Storage, Realtime). Theme: "Ink & Ivory" (`tailwind.config.ts`).

## How to run

```bash
npm install
cp .env.example .env.local          # fill in Supabase URL + anon key
npm run dev                         # http://localhost:3000
npm run typecheck                   # must stay clean
npm run build                       # must stay green
```

To connect a live database, follow `docs/CONNECT-DATABASE.md` end to end
(create Supabase project → apply `supabase/migrations` in order → seed →
promote an admin → deploy edge functions → wire Paystack).

## Conventions (please keep)

- **Business rules live in the database.** ID generation, price snapshots,
  stage→status transitions, payout scheduling and tag lifecycle are Postgres
  triggers/functions in `supabase/migrations/0003`. Add rules there, not only in
  the app, so every client behaves the same.
- **RLS is the security boundary.** Every table has policies
  (`0004_rls.sql`). The browser only uses the anon key. Never expose the
  service-role key to client code; use it only in server actions / edge
  functions (`src/lib/supabase/server.ts → createServiceClient`).
  Sign-up always creates a `customer` (role metadata is ignored) and only a
  platform admin can change a profile's role/status/verification columns
  (`0018`, `guard_profile_columns`). Views must either use
  `security_invoker = true` or filter their own rows (`order_summaries`), and
  new SECURITY DEFINER functions should `revoke execute ... from anon` unless
  they're meant to be public.
- **Schema changes:** add a new migration file (don't edit applied ones once the
  DB is live), then `npm run db:types` to regenerate `src/lib/database.types.ts`.
  Those entity types are `type` aliases (not `interface`) on purpose — Supabase's
  generics need the implicit index signature.
- **Launch city: Jos.** Demo data, form defaults (city "Jos") and examples
  use Jos areas (the demo laundry is Fold & Press, Rayfield —
  `/v/fold-and-press-rayfield`, tag prefix FPR). Times use `Africa/Lagos`,
  which is simply Nigerian time (WAT).
- **Money is NGN**, formatted via `src/lib/format.ts`. **Commission is the only
  revenue model** — since `0041` it is **added on top of the vendor's item
  prices** for the customer (₦200 shirt at 30% → customer pays ₦260, vendor
  receives ₦200), not deducted from the payout. Commission applies on **every**
  order (`0068` — it used to be dropped on express by `0042`). **Express is now
  a per-vendor surcharge the vendor keeps** (`0068`): each laundry sets its own
  `vendors.express_pct` at Vendor → Items → Services (NULL = the admin default in
  `platform_settings.express_pct`); it is added on top for the customer on an
  express order and paid out to the vendor. Premium stays the platform's.
  (₦200, 30% commission / 20% vendor express / 12.5% premium → normal 260,
  normal+premium 285, express 300, express+premium 325; the vendor receives
  200 normal, 240 express.) Commission is not added to delivery, premium
  extras (admin-priced) or the penalty.
  Subscription/combined plans are retired (migration `0015`): any such plans are
  deactivated and their vendors moved to the default commission plan, and the
  admin Plans & fees UI only offers commission. The `plan_type` enum still holds
  the old values for history, but nothing creates them.
- **Three orthogonal order dimensions:** service *kind* per item
  (`service_type`: wash & fold / dry clean / press), quality *tier* per order
  (`service_tier`: standard / premium — premium unlocks vendor-defined
  `service_extras`, see 0060), and *turnaround* per order (`turnaround`: normal / express;
  the express % is per-vendor with an admin default, see 0068). Order total =
  items + extras + delivery + express markup + premium markup + any reschedule
  penalty, all recomputed by DB triggers.
- **Percentage premium extras (`0058`):** a `service_extras` row is priced as a
  flat ₦ amount (`price_type='fixed'`, `price`) **or** a percentage
  (`price_type='percent'`, `percent`). A percentage extra's amount is
  `percent%` of the order's **items subtotal (customer prices)**, resolved
  **after check-in** by `recompute_order` (it updates the `order_extras.price`
  of percent rows, guarded by `price is distinct from` to avoid re-triggering
  itself). Like fixed extras the money goes to the **vendor** (it sits in
  `extras_total`/`v_sub`/`vendor_earnings`). `order_extras` snapshots
  `price_type`/`percent`; the price is 0 until check-in. Admin sets the type at
  Admin → Services & extras; the order forms show percent extras as "+X%" and
  the customer order page shows "X% of items / After check-in" until priced.
- **Per-vendor premium extras (`0060`):** `service_extras.vendor_id` — each
  laundry defines and prices its own premium extras (fixed ₦ or %) at
  **Vendor → Items → Premium extras** (`ExtrasManager.tsx` +
  `src/lib/vendorExtrasActions.ts`, business-wide manager only). RLS mirrors
  branches: active extras are publicly readable, a vendor's manager (or admin)
  writes its own (`is_vendor_manager(vendor_id)`). The order forms load/show
  only the **chosen laundry's** active extras; `createOrder`/`createVendorOrder`
  snapshot only extras belonging to that vendor. The old global admin list is
  retired (existing active globals were copied to every vendor by 0060); the
  Admin → Services & extras page now just keeps wash & dry and points to the
  per-vendor model.
- **Vendor services + price search (`0061`):** the three services stay the
  system-wide `service_type`, but each vendor chooses which it offers and
  renames the customer-facing label (`vendor_services(vendor_id, service,
  enabled, label)`; no row = offered + default label; public read, manager
  write; `src/lib/vendorServices.ts` resolves rows → labels/enabled). Managed at
  **Vendor → Items → Services** (`ServicesManager.tsx`, `saveVendorService`).
  Labels + the offered set flow to the public `/v/<slug>` Prices box and the
  check-in service dropdown (`OrderWorkspace` `serviceOptions`/`svcLabels`);
  internal/admin views still use the default `SERVICE_LABEL`. The public Prices
  box also has a responsive **search box** (`v/[slug]/PriceList.tsx`) to filter
  100+ items, and an item's **service is editable** in the Items manager
  (`updateItemService`, guarded against a duplicate item+service).
- **Tiered promo codes (`0062`):** a promo (vendor-funded **or** platform-funded
  admin) can be a flat % / ₦ **or** tiered by order value — one code whose %
  depends on the subtotal (`promo_codes.tiers` jsonb `[{min,pct}]`; e.g.
  10% ≥ ₦3,000, 15% ≥ ₦10,000, 20% ≥ ₦20,000). `redeem_promo` snapshots the
  tiers onto `orders.discount_tiers`; `recompute_order` picks the **highest tier
  the current subtotal reaches** (so it follows the total through check-in) and
  gives **no discount below the lowest minimum**. The optional max-discount cap
  still applies; vendor-funded vs platform-funded is unchanged (set by
  `vendor_id`). Set at **Vendor → Promos** and **Admin → Promos** via the shared
  `src/components/promo/PromoDiscountFields.tsx` (Flat/Tiered toggle + tier rows)
  and `src/lib/promoForm.ts` (`parsePromoFields`, `promoDiscountLabel`). Flat
  codes are unchanged (`discount_tiers` null).
- **Lucky win on tiered promos (`0065`):** a tiered code can reward a lucky
  order — the setter enters N (`promo_codes.lucky_use`) and **every Nth use**
  (N, 2N, 3N…) gets the code's **top tier** regardless of order value, even
  below the lowest tier minimum. `redeem_promo` counts under the `used_count`
  row lock (so concurrent redemptions can't both be the Nth) and sets
  `orders.lucky_win`; `recompute_order` then uses `max(pct)` of the tiers
  instead of the subtotal-reached tier. Tiered codes only. Funding is unchanged
  (`discount_vendor_funded` follows `vendor_id`), so a vendor-funded code's
  lucky discount still comes out of the vendor payout, a platform code's
  doesn't. Set in the shared `PromoDiscountFields` (tiered mode only); the
  winning customer sees a "🍀 Lucky win!" banner on their order page.
- **Premium extras, applied per garment at check-in (`0066`/`0067`):** extras
  are **always per-item** (no vendor-side scope toggle — `service_extras.scope`
  is kept but always written `'item'`). The **customer picks desired extras on
  any order** at checkout (no premium-tier gate) — stored on `order_extras` with
  `applied=false` and **not charged**. **Staff apply and price them at
  check-in**: add an extra to one garment, or **"Apply to all items"** (one row
  per item, dedup-guarded). `order_extras.order_item_id` is the garment; a % is
  of that item's price. `recompute_order` counts only `applied` rows (the
  whole-order percent branch stays for older rows but nothing creates them now).
  UI: Vendor → Items (`ExtrasManager`, just name + price); the check-in workspace
  (`OrderWorkspace`) has a per-item extra picker on each item + an "Apply to all
  items" panel that also shows the customer's requests, and a **Confirm total**
  button (`confirmOrderTotal`) that stamps `orders.total_confirmed_at` and fires
  `order_priced` to the customer (stays editable — can re-confirm). Server
  actions: `applyItemExtra`/`applyExtraToAllItems`/`removeOrderExtra`/
  `confirmOrderTotal` (`vendor/actions.ts`). **Invoice:** on-demand PDF at
  `/api/invoices/[id]` (RLS-scoped; `src/lib/invoice.ts` via the shared
  `buildReportPdf`), a "Download invoice" button on the customer + vendor order
  pages, and the `order_priced` email links/attaches it (Confirm stores the PDF
  to the existing private `invoices` bucket; `send-notification` signs
  `invoice_url` and attaches it — redeploy the function to activate the designed
  email; until then the plain template still sends with the order-page link).
- **Who earns what (`0041`/`0042`):** `orders.commission_markup` is the rate
  added to item prices — the global commission on a normal order, 0 on an
  express order — set on insert by trigger and only changed by a turnaround
  change (`orders_reprice_on_turnaround` then re-prices the items).
  `order_items.price_at_checkin` stays the **vendor's** price;
  `order_items.customer_price` = price × (1 + rate), rounded to the whole naira
  (`src/lib/pricing.ts` mirrors it). `orders.items_total` is the customer's
  item sum, `vendor_items_total` the vendor's, `commission_total` the gap.
  Express/premium markups are % of the **vendor's** price (items + extras). The
  **express markup is the vendor's and is paid out to them** (`0068`); the
  **premium markup is kept by the platform**. A vendor-funded promo costs the
  vendor only its share (vendor subtotal ÷ customer subtotal); the bulk discount
  is platform-funded. `orders.vendor_earnings` (also on `order_summaries`) is
  what the vendor receives: vendor prices + extras + the express surcharge +
  delivery − its promo share;
  `schedule_payout_if_ready` pays exactly that with `fee = 0`. Orders with
  `commission_markup` NULL (placed before 0041) keep the old rules: customer
  pays the vendor price and the commission is deducted as the payout `fee`.
  The public page (`get_vendor_profile`) shows customer prices; the vendor
  order page shows both prices and, for business-wide managers, "You receive". A
  non-collection penalty (% of delivery fee, admin-set) is added on reschedule
  when the customer was at fault (`apply_delivery_reschedule`). Everything
  lives on one page, Admin → Fees & charges (the old Plans & fees tab redirects
  there): commission (stored on the default plan; `schedule_payout_if_ready`
  always uses it, `0022`), the **default** express % and premium %
  (`platform_settings`), plus delivery fee, penalty and referral reward. The
  commission and premium are platform-wide; the express % here is only the
  default — each vendor sets its own `vendors.express_pct` at Vendor → Items → Services
  (`setExpressRate`, `ExpressRate.tsx`; NULL = fall back to the default) and
  keeps the surcharge (`0068`). `recompute_order` resolves the effective rate as
  `coalesce(vendors.express_pct, platform_settings.express_pct)`. Vendors can't
  change their own status/plan/KYC flag/slug/tag prefix (`guard_vendor_columns`),
  but a business-wide manager **can rename the business** at Vendor → My page
  (`renameVendor` → `vendors.name`; `RenameBusiness.tsx`). `name` isn't a
  guarded column and the `vendors_manager_update` RLS policy allows it; the
  `slug` (public `/v/<slug>` link) is generated once and stays fixed on rename,
  so shared links/QRs keep working. The new name flows everywhere the name is
  read live (public page, receipts, emails, dashboards).
- Server Components fetch; interactive bits are small client components calling
  server actions in each area's `actions.ts`.
- **Homepage marketing extras (`0063`):** the landing page (`src/app/page.tsx`,
  a server-injected HTML string) renders two React pieces in its return: a
  **mailing-list capture** (`components/marketing/MailingListForm.tsx` →
  `subscribeMailingList` in `src/lib/subscribeActions.ts`, stored in
  `mailing_list` — anon insert, admin-read RLS; email required, phone optional,
  duplicate email is a no-op), inserted just above the footer; and a **WhatsApp
  floating button** with a pulse-ring effect (`components/marketing/WhatsAppFab.tsx`,
  pure anchor + CSS, raised above the existing `.floatcta` pill). The WhatsApp
  number is `NEXT_PUBLIC_WHATSAPP_NUMBER` (digits only, intl format) with a
  prefilled default message. Note: inline `<style>` in these components uses
  `dangerouslySetInnerHTML` to avoid a server/client escaping hydration
  mismatch. Admins see the captured contacts at **Admin → Mailing list**
  (`app/admin/mailing-list`, platform-admin only) — count, per-contact Email /
  WhatsApp reach-out, Copy-all-emails / Email-all-BCC / CSV export
  (`MailingListTools.tsx`). **Broadcast to them (`0064`):** "Mailing-list
  subscribers" is an audience group in Admin → Emails — `newsletter_audience()`
  unions the list in (de-duped by email; an account wins, an opted-out account
  is never mailed even if listed), `mailing_list` got its own
  `unsubscribe_token`/`unsubscribed_at` so each gets a working one-click
  unsubscribe, and `unsubscribe_newsletter()` handles both. The group is
  independent of the account-only "everyone"; the send-newsletter edge function
  needed no change (it already tolerates a null `profile_id`).
- **Multi-branch vendors (`0033`):** a vendor is the business (name, KYC,
  commission, one shared price list, one payout account, one `/v/<slug>`
  link); `branches` are its shop locations (address, hours, open switch). Every
  vendor gets a main branch on creation (trigger), mirrored onto the vendor row
  so older code keeps working. `orders.branch_id` is set on insert (chosen →
  staff's own branch → main) and must be active. `vendor_memberships.branch_id`
  NULL = business-wide; set = that branch only — staff see only their branch's
  orders (`can_staff_branch` in orders RLS, `order_summaries`, `confirm_pickup`,
  `apply_delivery_reschedule`; child tables follow via orders RLS).
  `is_vendor_manager()` means a **business-wide** manager: only they (and
  platform admins, at Admin → Vendors → a vendor) add/edit branches (staff
  are placed at a branch from Team) (`src/lib/branchActions.ts`, `components/branches/BranchManager.tsx`,
  Vendor → Branches). Customers pick a branch when ordering; the public page
  lists branches with per-branch order links (`?branch=`); the queue has a
  branch filter for business-wide staff; ledger has income by branch; vendor
  new-order alerts go to that branch's staff + business-wide staff.
- **Trip pricing — pickup & delivery (`0035`/`0047`):** Admin → Fees & charges →
  Delivery pricing sets one fee for a trip between the branch and the
  customer's address: flat, or by distance (`GOOGLE_MAPS_API_KEY`,
  server-side only, `src/lib/maps.ts`): base + per-km × driving km (Routes API
  computeRoutes), at least the minimum, rounded up to ₦50
  (`src/lib/deliveryPricing.ts`). Any failure (no key, address not found) falls
  back to the flat fee. **Pickup ("Pick up from me") and delivery ("Deliver to
  me") each cost one such trip** — an order that is both picked up and
  delivered pays both (`0047`). The server prices each leg at creation from the
  same address (`orders.delivery_fee`/`delivery_distance_km`,
  `orders.pickup_fee`/`pickup_distance_km`); the order form shows a live quote
  per chosen leg (`quoteDeliveryFee`, one quote serves both). `recompute_order`
  is the single place the total is worked out, so both fees are added to what
  the customer pays and kept by the vendor (its rider makes each trip) — total,
  `vendor_earnings` and the payout all include them. The non-collection penalty
  stays a % of `delivery_fee` only. Pickup/delivery orders take an address
  (`customer_addresses`, geocoded on save; `orders.pickup_address_id` is the
  customer's address for both legs).
  **Who keeps the delivery fee (`0048`):** the customer always pays it, but who
  keeps it follows `orders.delivered_by` — `own_rider` (or unset) → the vendor
  keeps it; `dispatch_partner` → the platform keeps it and settles the dispatch
  company out of band. Pickup is always the vendor's own rider, so the pickup
  fee always goes to the vendor. `delivered_by` follows the vendor's rider
  choice: `assign_order_rider` sets it from the assigned rider's kind on a
  delivery order and re-prices (`recompute_order`), so the delivery fee is in
  `vendor_earnings`/the payout only for own-rider deliveries; the vendor order
  page says so in "You receive".
- **Wash & dry only (bulk) (`0049`):** the full service is wash, dry, press &
  fold; this adds an optional flat-rate "wash & dry only" service for bulk
  family loads. Admin → Services & extras sets one platform price
  (`platform_settings.wash_dry_price` — the base the laundry receives; 0 = the
  offering is off) and the qualifying clothes count (`wash_dry_min_items`). A
  vendor opts in on Vendor → My page (`vendors.offers_wash_dry`, manager only).
  A customer who picks it (shown only when the chosen laundry offers it) places
  a flat-priced order (`orders.wash_dry`, `orders.wash_dry_price` snapshots the
  base); the customer pays base + commission (0041 model), the vendor keeps the
  base; standard tier only (no premium extras); express still allowed; trips
  added as usual. `recompute_order` prices a wash-&-dry order from the flat base
  instead of the per-item sum (items still tagged for tracking, prices ignored).
  A new after-insert reprice (`orders_reprice_on_insert` → `reprice_new_order`)
  gives every order its price straight away — essential here (priced before any
  check-in) and it also makes a pickup-only order show its pickup fee at once.
- **Partner Agreement (`0034`):** the terms vendors accept (`/apply`, Vendor →
  Verification) are `agreement_clauses`, edited at Admin → Partner agreement
  (add, edit, reorder, hide, delete). Any change bumps
  `platform_settings.agreement_updated_at`; vendors who accepted earlier are
  asked to accept again. More than 3 paragraphs → scrollable box
  (`components/ui/AgreementText.tsx`). `src/lib/legal.ts` holds the title and
  the fallback clause.
- **Legal pages (`0052`):** Privacy Policy, Terms of Use and Privacy Choices
  (cookies) are public pages at `/legal/[doc]` (`doc` ∈ privacy/terms/cookies),
  linked in the homepage footer. Each is a list of ordered clauses in
  `legal_clauses` (doc-scoped), edited by platform admins at Admin → Legal pages
  exactly like the Partner Agreement (add/edit/reorder/hide/delete per doc;
  changes go live immediately, no re-accept bump). Public read (`active or
  is_platform_admin`), admin-only write. `src/lib/legalDocs.ts` holds the doc
  metadata + `getLegalDoc`; `src/app/legal/[doc]/page.tsx` renders them. Customer
  sign-up now has a **required** "I agree to the Terms of Use and Privacy Policy"
  checkbox (same pattern as `/apply`); `signUp` refuses without it and records
  `profiles.terms_accepted_at` (best-effort, not a guarded column).
- **NDPR data rights (`0057`):** the Privacy Policy is a full NDPR policy
  (processors, EU hosting + international transfer, retention, data-subject
  rights, DPO contact — still admin-editable). Customer → Account has a "Your
  data & privacy" section: **Download my data** (`/api/account/export`, a
  JSON copy of the signed-in user's profile/addresses/orders/reviews/tickets,
  read RLS-scoped) and **Delete my account** (`deleteMyAccount` in
  `customer/account/actions.ts`): customers only, refused while an order is
  open (not closed/cancelled); anonymises the profile (PII nulled,
  `status=suspended`, `deleted_at` set — `0057`), deletes saved addresses,
  scrubs + soft-deletes the auth user (keeps order FKs intact, blocks login),
  audit-logged. Order/payment records are retained for legal/accounting
  obligations. Uses the service key (`guard_profile_columns` only gates
  anon/authenticated, so the service role may set these columns).
- **Printable tags (`0036`):** Vendor → Tags and Admin → Tags (per vendor).
  `generate_tags(vendor, count)` (business-wide manager or platform admin,
  1–500) makes a `tag_batches` row + `free` tags coded `PREFIX-NNNN`
  (e.g. `FPL-0042`; grows past 9999). `vendors.tag_prefix` is set
  automatically when the vendor is created (trigger `set_vendor_tag_prefix`:
  name initials, or a one-word name's first 3 letters —
  `vendor_tag_prefix_base`), unique across vendors (FPL, FPL2, FPL3…), kept on
  rename, and only an admin can change it (`guard_vendor_columns`). Numbers
  come from `vendors.tag_seq` under a row lock and are never reused; a number
  whose code already exists is skipped. `/api/tags/pdf?batch=|ids=[&only=missing,damaged][&reprint=1]`
  `&size=20|25|30` (square tags in mm, default 25; picker remembered per
  device, `src/lib/tagSizes.ts`) renders A4 sheets (`src/lib/tagPdf.ts`:
  tags edge to edge with shared dashed cut lines, punch mark on the left,
  QR = the code, code in Courier — on two lines at 2 cm — and a 5 cm ruler
  to check the print wasn't scaled). Each QR's mask is picked so zxing (the
  decoder in html5-qrcode) reads it (`src/lib/qrScannable.ts`; ~1 in 5 small
  codes otherwise can't be read by it); the scanner also uses the phone's
  native BarcodeDetector when present. The route counts prints; a
  reprint puts missing/damaged tags back in service. Staff mark tags
  `missing`/`damaged`/found (`src/lib/tagActions.ts`); closing an order only
  frees `in_use` tags. UI: `components/tags/TagManager.tsx`.
- **Bad reviews (`0037`/`0038`):** a 1–2★ review fires `review_low` (vendor
  staff for that branch + business-wide, and admins) from `submitReview`.
  Admin → Vendor quality reads `get_review_watchlist()` (flagged: 3+ bad in
  30 days, or 2+ and rising vs the previous 30, or 30%+ of 5+ reviews; watch:
  any bad in 30 days) and escalates in order inquiry → warning → suspension
  (`vendor_quality_actions`, `admin/quality/actions.ts`; suspension sets the
  vendor suspended; `resolved` closes a case). Each step emails/WhatsApps the
  business-wide managers (`vendor_inquiry`/`vendor_warning`/
  `vendor_suspended`, payload `vendor_action_id`); they reply at
  Vendor → Reviews (`respond_quality_action`).
- **Platform shop (`0069`):** a platform-owned accessories storefront. Products
  are the platform's own (not a vendor's) — admins manage them at **Admin → Shop**
  (`shop_products`: name, description, price, photos, active; public `shop-images`
  bucket, admin-write RLS; `src/app/admin/shop/*`, `src/lib/shopActions.ts`).
  **Multiple photos (`0070`):** `shop_products.image_paths` (text[], up to 8) is
  the gallery; `image_path` stays the cover (first photo) so cards/thumbnails/OG
  previews are unchanged. Admin uploads/removes/reorders photos (first = cover);
  the item page shows a gallery (`shop/[id]/Gallery.tsx`). The
  active catalogue is **publicly readable and shown on every vendor's public page**
  (`/v/<slug>` Shop section) for visibility, and each item has its own public page
  `/shop/[id]` (image, description, quantity, **Buy now**; signed-out buyers go via
  `/login?next=`). A purchase is a `shop_orders` row (`create_shop_order` RPC
  snapshots name+price server-side; `SH-xxxx` code) — it is **not** a laundry
  order, so it never touches `orders`/`payments`/payouts. **All sale money is the
  platform's** (no vendor payout, no commission). `buyNow` (`src/app/shop/actions.ts`)
  creates the pending row then calls `create-payment` with `{shop_order_id}`; that
  function initialises Paystack/Flutterwave with a reference stored on
  `shop_orders.reference` (no `payments` row). The **webhooks settle by reference**:
  if a `charge.success`/`charge.completed` reference matches no `payments` row they
  call `settleShopOrder` (`supabase/functions/_shared/shopNotify.ts`) which marks
  the row paid and emails the **customer** (receipt) and **admins** (arrange
  pickup/delivery) — self-contained Resend sender so the webhooks don't bundle the
  big `emails.ts`; designed previews live in `src/lib/emails.ts`
  (`shop_purchase_customer`/`shop_purchase_admin`). Fulfilment is off-app: admins
  see paid sales + customer contact at Admin → Shop → Sales and **Mark fulfilled**
  (`markShopOrderFulfilled`). Customers see their receipts at **Customer →
  Purchases** (`/customer/purchases`). Dev simulator (no payment keys) marks the
  purchase paid directly. Deployed live: `create-payment`, `paystack-webhook`,
  `flutterwave-webhook`.
  **Variants (`0071`):** a product can carry per-size prices and colour tags.
  `shop_products.sizes` (jsonb `[{label, price}]`) — admin adds rows with an
  **Add size** button at Admin → Shop; when a product has sizes the chosen size
  sets the unit price and the base `price` becomes the **"from"** price (cards,
  item page and vendor-page cards show "from ₦X"). `shop_products.colors`
  (text[]) — admin adds colour tags; the customer taps one when buying. The
  customer picks size/colour in `BuyBox` (`shop/[id]`); `buyNow` calls the new
  `place_shop_order(p_product, p_qty, p_size, p_color)` RPC (replaces
  `create_shop_order`, which is kept so live changes stay drop-free) — it
  **resolves the size's price server-side** (so it can't be spoofed) and
  validates the colour against the product's list. The purchase snapshots
  `shop_orders.size_label` / `.color`, shown on the item receipts, Admin → Shop
  → Sales, Customer → Purchases, and a "Variant" row on the settle emails
  (`_shared/shopNotify.ts`, both webhooks redeployed).
  **Storefront + share preview:** the vendor public page Shop section is titled
  **Laundriroom Marketplace** and shows at most 6 items; when more exist a
  **"Show more"** link opens the full public storefront `/shop`
  (`shop/page.tsx` + `shop/ShopGrid.tsx` — a responsive 2→3→4 card grid with a
  name/description search box once there are >6 products). Each item page's
  `generateMetadata` sets `metadataBase` + Open Graph/Twitter image from the
  product's **cover photo** (hardened with try/catch so a load hiccup can't fall
  back to the site default), so a shared `/shop/<id>` link previews the product
  image, not the app icon.
- **Remove an item at check-in (`0072`):** branch staff (or an admin) can take a
  checked-in garment back off an order — a mistaken tag or a duplicate — via a
  Remove (trash) button on each item row in `OrderWorkspace`, shown only while
  the order is still open for check-in (`canCheckIn`). It calls `removeOrderItem`
  (`vendor/actions.ts`) → the `remove_order_item(p_item)` SECURITY DEFINER RPC,
  which authorises with `can_staff_branch`/`is_admin`, refuses once the order is
  past "processing" (`ORDER_LOCKED`), **frees the bound tag** (status→free, the
  `tags.current_item_id` FK has no ON DELETE) and deletes the item; its
  item-scope extras cascade and `recompute_order_totals` re-prices.
  **Sub-code fix (`0073`):** `assign_item_subcode` (0003) numbered a new item
  `count(*) + 1`, which collided with the `order_items_order_id_sub_code_key`
  unique constraint once an item had been removed (0072) — the count no longer
  matched the highest existing number, so the next check-in reused one. It now
  numbers from the **highest existing suffix + 1**
  (`max(regexp_replace(sub_code,'.*-',''))`), robust to deletions.
- **Live database:** migrations 0001–0073 are applied to the hosted project
  (0033–0038 on 2026-11-03, 0039–0045 on 2026-11-04, 0046–0073 since, via the
  Supabase MCP `apply_migration`/`execute_sql`, versions
  recorded in `supabase_migrations.schema_migrations`). The MCP asks for an
  approval this cloud session can't show whenever SQL contains `drop …`
  statements, so live changes went in drop-free (`create or replace trigger`,
  `alter policy`) — same end state as the migration files.
  `supabase/manual/apply-0033-0038.sql` is the SQL Editor fallback (two
  transactions, self-checks, re-runnable).
- **Team (staff management):** Vendor → Team (business-wide manager only) and
  Admin → Vendors → a vendor (platform admin, on the vendor's behalf) use
  `components/team/TeamManager.tsx` + `src/lib/teamActions.ts`: invite by
  email (Supabase invite → the person sets their own password at
  `/reset-password`, then signs in at `/login`), set role (Manager /
  Attendant) and branch, send a login link (password-reset email), remove
  (membership deleted, account back to `customer`). An email that already
  has an account is attached (a customer account becomes staff); laundriroom
  admin/support emails and people at another vendor are refused; the last
  main manager can't be demoted or removed; you can't change yourself.
  Actions run with the service key after an explicit permission check and
  are written to `audit_log`. `loadTeam` (`src/lib/teamData.ts`) shows sign-in
  status ("Invite sent" until first sign-in). Branches page no longer moves
  staff. Needs `SUPABASE_SERVICE_ROLE_KEY` and `NEXT_PUBLIC_SITE_URL`.
- **Money is manager-only (`0040`):** ledger, payouts and the payout account
  are readable only by `is_vendor_manager` (business-wide) + admins; Ledger
  and Team are hidden from attendants/riders/branch managers (`VendorShell`
  `isManager`), the Ledger page refuses them, and the statement / payouts /
  transactions PDFs return 403 for them (`canSeeVendorFinances`).
- **Staff attribution (`0039`):** staff sign in with their own accounts (no
  name dropdown), so the DB records who acted: `order_items.checked_in_by`
  (default `auth.uid()`), `orders.picked_up_by` (set by `confirm_pickup`),
  `stage_events.pressed_by` (stages, out for delivery, handover) and
  `orders.created_by`. `get_order_activity(order)` (staff of that branch +
  admins) feeds the Activity panel on the vendor order page
  (`components/orders/OrderActivity.tsx`) and "checked in by" on each item.
  Check-in photos and condition notes are optional.
- **Tag search:** Vendor/Admin → Tags has "Find a tag" (type or scan a code,
  or just the number) to mark missing/damaged/found or reprint one tag
  (`searchTags` in `src/lib/tagActions.ts`); a batch's list filters by code.
- **Support photos (`0039`):** customers (new ticket + replies) and support
  (replies) can attach up to 4 photos (`components/support/PhotoAttach.tsx`,
  shrunk to ≤1600px client-side) to the private `support-attachments` bucket
  under `<user id>/…`; paths go in `support_messages.attachments`
  (`cleanAttachments` checks them; trigger `guard_support_message` forces
  `author_id = auth.uid()` and own-folder paths). Pages show them via
  `signSupportPhotos` (1-hour signed links, service key after the viewer's
  own RLS read of the messages).
- **Password fields** use `components/ui/PasswordInput.tsx` (Show/Hide).
- **Responsive dashboards:** admin and vendor shells share `ShellNav` — a fixed
  sidebar on desktop (lg+), a top bar with a Menu button (all links + account)
  below that. Wrap data tables in `table-scroll` (globals.css): it scrolls
  sideways with edge shadows and keeps a readable min-width below lg. Page
  heading rows use `flex flex-wrap … gap-3` so badges/buttons wrap on phones.

- **Emails (`0043`/`0044`):** Admin → Emails (`/admin/emails`; the old
  `/admin/newsletters` links redirect) — email broadcasts, each with a kind
  (`newsletters.kind`: newsletter, promotion, announcement or service update;
  `src/lib/emailKinds.ts`). The tables keep the `newsletters` names. Platform
  admins only; support agents see a notice. "New email" creates the draft
  first (reusing the last header/footer images), then opens the editor
  (`components/newsletter/NewsletterEditor.tsx`): type, subject, preview text,
  header image, rich-text body (`RichTextEditor.tsx`: contentEditable +
  toolbar — heading/subheading, bold/italic/underline/strike, lists, quote,
  link, alignment, divider; paste is cleaned client-side), button text + link
  (http/https only), footer image, live desktop/phone preview (sandboxed
  iframe), audience = groups (customers, laundry managers, all laundry staff,
  laundriroom team, everyone) and/or chosen people, recipient count, Save
  draft / Send test to me / Send (confirm). Images go to the public
  `newsletter-images` bucket (`ImageSlot.tsx`, shrunk to 1200px). Server
  actions (`app/admin/newsletters/actions.ts`) clean the body with
  `sanitize-html` (`src/lib/newsletterHtml.ts`) on every save. The email is
  rendered by `src/lib/newsletter.ts`, mirrored to
  `supabase/functions/_shared/newsletter.ts` (keep in sync). Edge function
  `send-newsletter` (service key only) claims the draft (draft → sending, so
  it never goes twice), resolves `newsletter_audience()` (active, has email,
  not `profiles.newsletter_opt_out`), logs `newsletter_recipients`, then sends
  via the Resend batch API in the background, each email with its own
  unsubscribe link (`/unsubscribe?t=<profiles.unsubscribe_token>`, asks for a
  click) and one-click `List-Unsubscribe` (POST `/api/unsubscribe`). A sent
  email is locked (`guard_newsletter`, kind included) and shows a delivery
  report; Duplicate makes a new draft. Opt-out covers every kind. Customers
  also toggle "Emails from laundriroom" on their account page. Needs Resend connected (Admin → Integrations)
  + `RESEND_API_KEY`, and `SITE_URL` (secret) or `NEXT_PUBLIC_SITE_URL`.
- **Promo QR codes:** Admin → Promos shows a QR for the website and, per
  promo row, a QR for `/customer/order?promo=CODE` (plus `&vendor=<slug>` for
  a laundry's own code); Vendor → Promos shows their `/v/<slug>` page QR and
  one per promo (`components/promo/QrCard.tsx`: copy link, print-ready PNG
  with the code under the QR, or an A4 PDF made in the browser with pdf-lib —
  logo, 12 cm QR, code, link; links built by `src/lib/promoLinks.ts`). These
  QRs and the My page QR (which also has PNG + PDF downloads; shared
  `src/lib/qrPdf.ts`, text made font-safe by `pdfSafe`) carry the laundriroom mark in the middle
  (`src/lib/qrWithLogo.ts`: error correction H, logo badge ~22% wide; checked
  to decode with zxing down to 120px). Tag QRs stay plain (tiny prints). The
  order form shows a banner for `?promo=` and `createOrder` applies it with
  `redeem_promo` right after the order is created; the order page says
  whether it applied (`promo_applied` / `promo_error`). Signed-out scans go
  through sign-in/sign-up and come back to the same link.
- **Rider list (`0045`):** `rider_contacts` — one list per business of the
  laundry's own riders and dispatch-company riders (name, phone, own/dispatch,
  company, notes, optional `branch_id`; NULL = every branch). Riders have no
  login. Phones match by digits (`phone_key()`: 0803… = +234 803…; unique per
  vendor; `src/lib/phone.ts` mirrors it and builds Call/WhatsApp links). Any
  staff member reads (their branch + business-wide riders) and adds; only
  managers edit/archive (`can_manage_riders`: business-wide managers any
  rider, branch managers their branch's); `guard_rider_contact` keeps
  `vendor_id`/`created_by` fixed. On a delivery order the rider box is
  `components/riders/RiderPicker.tsx`: search/pick, or "+ New rider" with
  "Save to Dispatch list" → `assign_order_rider()` (branch staff/admin; reuses an
  existing number and un-archives it; a new contact gets the adder's branch;
  empty name+phone clears). The order keeps its own copy (`rider_name`,
  `rider_phone`, plus `rider_contact_id`), so editing/archiving a contact never
  changes past orders. Vendor → Dispatch (`app/vendor/dispatch`; the old `/vendor/riders` link redirects;
  `components/riders/RiderManager.tsx`) lists them with order counts.
  Pickups don't use the picker yet.
- **Payment before handover (`0046`):** the customer's 4-digit delivery code
  (`orders.handover_code`, shown on their order page until the order closes)
  closes an order only through `confirm_handover(order, code)`: it refuses
  until a payment has succeeded (`PAYMENT_PENDING`, the vendor is told to get
  the customer to pay and retry), then checks the code (`WRONG_CODE`). A
  payment no longer closes a pay-on-delivery order by itself
  (`on_payment_succeeded` only schedules the payout); the order stays
  Ready / Out for delivery. API users can't insert a `handover` stage
  directly (`guard_stage_event`). The vendor's rider box and the rider's
  WhatsApp message never show the code. Pressed processing stages stay ink
  (`OrderWorkspace` gets `doneStages`).
- **Tags at check-in (`0046`):** `check_item_tag` (before insert/update of
  `order_items.tag_code`) only accepts the order vendor's generated tags that
  are free (or already on this item): `TAG_UNKNOWN` / `TAG_IN_USE` /
  `TAG_UNAVAILABLE` (missing, damaged, retired). Codes are upper-cased; a
  bare number becomes `PREFIX-NNNN`. The check-in form requires a tag.
- **Nearest laundry:** the customer order form has "Find the nearest
  laundry" (phone location or a saved address) → `nearestBranches`
  (`customer/actions.ts`): straight-line km to every geocoded branch, then
  road km for the 10 closest in one Routes API `computeRouteMatrix` call
  (`drivingDistancesKm` in `src/lib/maps.ts`); without a key it stays
  straight-line. Laundries sort nearest first with "km away", and the
  nearest open laundry + branch is pre-selected (not when opened from a
  laundry's own link). The "Find the nearest laundry" box shows only
  when Google Maps is connected **and** the admin has turned on distance
  pricing (`mapsConfigured() && pricing.mode === "distance"`, passed as
  `nearestEnabled`); otherwise it's hidden.
- **Provider keys + function auth (`0046`):** Admin → Integrations stores the
  Resend / WhatsApp / SMS key in Supabase Vault (`set_integration_secret`,
  platform admins; read by edge functions with `integration_secret`, service
  role only; `supabase/functions/_shared/secrets.ts` falls back to the
  `RESEND_API_KEY` / `WHATSAPP_API_TOKEN` secrets). "Save & send test" really
  tests (Resend: email to you; WhatsApp: token can see the phone number ID)
  and shows the provider's error (`integration_settings.last_error`); an empty
  key box keeps the stored key; Disconnect deletes it. The server-only
  functions accept either service-key kind (old JWT or `sb_secret_…`):
  `_shared/auth.ts → isServiceCaller` — the hosted functions' own
  `SUPABASE_SERVICE_ROLE_KEY` is now an `sb_secret_` key while the app holds
  the JWT, which is what made sending say "unauthorized". The app passes
  `site_url` to `send-notification` for links/logo when the `SITE_URL` secret
  isn't set. `process-payouts` checks the hourly job's secret with
  `cron_secret_ok` (Vault copy), so `CRON_SECRET` is optional.
- **Order detail + customer contact (`0051`):** both backend dashboards open a
  single order to follow up on it. Admin → Orders rows link to
  `/admin/orders/[id]` (full detail: status, items, extras, payment breakdown,
  timeline from order milestones + `stage_events`, delivery/rider, and a
  prominent **Customer contact** card; an "in progress" banner flags open
  orders). Vendor → Queue → an order (`/vendor/orders/[id]`) now shows the same
  contact card. Vendor staff can't read customer `profiles` directly (RLS is
  self/admin), so contact comes from `get_order_contact(order)` — a SECURITY
  DEFINER accessor returning name/phone/email/pickup-address only to admins and
  that order's vendor staff (branch-scoped via `can_staff_branch`), `execute`
  revoked from anon. `components/orders/OrderContactCard.tsx` renders Call /
  WhatsApp (order code prefilled) / Email actions (`src/lib/phone.ts`).
- **Admin vendor/user tools:** Admin → Vendors (list + a vendor's page) has
  Reset password (emails the vendor's business-wide managers) and Delete
  (`admin_delete_vendor`: only a vendor with no orders — `HAS_ORDERS`
  otherwise, suspend instead; its staff become customers; audit-logged).
  Admin → Users has Reset password per user (`sendPasswordReset`).
- **Set-up guide:** `docs/setup/laundriroom-setup-guide.pdf` (Google Maps,
  WhatsApp, Resend), from `docs/setup/setup-guide.html` via
  `scripts/render-setup-guide.mjs`.
- **Training decks:** `docs/presentations/` holds the team training deck and
  the Partner Playbook: PDFs, speaker notes and the slide sources (claude.ai
  Slides format, with images). Rebuild the PDFs with
  `scripts/render-deck-pdf.mjs` after editing a slide, and update the decks
  when a workflow or money rule they describe changes.

## State of the build

**Working end to end:** auth + role routing (6 roles), the full database
(validated against Postgres, including order→pay→payout and RLS isolation),
customer order/track/pay, vendor check-in/stages/handover/requests/ledger,
admin **dashboard home (live platform totals)**, **orders overview across all
vendors**, **user management** (edit role/status, attach staff to a vendor,
delete, message by email/WhatsApp), vendors/plans/payouts/communications/
integrations, **support & complaints** (customer tickets with predefined
categories/subcategories + "Other", threaded replies; support agents handle
them under Admin → Support), **claims & lost items** (customer raises damage/loss
on an order/item; admins resolve under Admin → Claims using item-level evidence —
check-in photos + condition notes), **check-in evidence** (attendant adds photos
+ condition notes per item at check-in), **analytics** (Admin → Analytics:
revenue, avg turnaround, top items, repeat rate via `get_analytics()`),
**promo codes** (admin platform-funded at Admin → Promos, or vendor-funded at
Vendor → Promos; `redeem_promo` snapshots the discount, scopes vendor codes to
that vendor, and `schedule_payout_if_ready` deducts a vendor-funded discount
from the vendor's gross while a platform discount leaves it whole) and
**referrals** (per-customer `referral_code`; a first completed
order by a referee auto-issues an owner-scoped reward promo to the referrer),
dispatch-partner logging (`dispatch_reference`), **rider assignment**
(vendor/attendant assigns a rider — own or dispatch — on the order workspace via
`assignRider` → `assign_order_rider`, picked from the saved rider list or typed in, storing `rider_name`/`rider_phone`; the rider is shown the order
code + handover PIN to carry, and the vendor manages delivery status in-app, so
riders need no login), **QR camera scanning** (`QrScanner` + `html5-qrcode`:
attendants scan a tag's QR into the check-in form instead of typing it),
**vendor self-serve applications** (public `/apply` form inserts into
`vendor_applications` under anon RLS; admins review at Admin → Applications and
approve to auto-create a pending vendor. Since `0050` a signed-out applicant also
sets a password: `submitApplication` signs them up as a `customer` and stores
their id on `vendor_applications.applicant_id`, so they can sign in and track
status at `/apply/status` while they wait — the customer home shows a banner, and
an owner-read RLS policy lets them read only their own application. On approval
`approveApplication` links that account to the new vendor as a business-wide
manager — `role → vendor_manager` + a `branch_id`-NULL `vendor_memberships` row,
written with the service key, never touching a laundriroom staff account — so the
same login reaches the vendor dashboard. Applications made before 0050, or by an
already-signed-in user, carry the signed-in id or none and fall back to the old
invite-from-Team path), **platform-funded bulk discount**
(Admin → Promos: set a qualifying item count + %; `recompute_order` takes it off
the items subtotal of any order that reaches the threshold, snapshotted to
`orders.bulk_discount`; it's platform-funded so `schedule_payout_if_ready` never
deducts it from the vendor gross), **vendor KYC verification** (post-onboarding,
non-blocking: vendors upload ID + CAC to the private `vendor-docs` bucket at
Vendor → Verification; admins review and mark `vendors.kyc_verified` at
Admin → Verification), **leakage analytics** (Admin → Leakage:
`get_leakage_analytics()` surfaces per-vendor disintermediation signals —
one-and-done customer rate and lapsed-repeat customers, i.e. customers who
engaged then went quiet >45 days — to flag vendors who may be taking
platform-introduced customers off-app), **non-circumvention agreement** (shared
clause in `src/lib/legal.ts`, accepted at `/apply` with a required checkbox —
stored on `vendor_applications.agreed_terms/agreed_at` — and acknowledged in-app
by the vendor manager at Vendor → Verification, stored on
`vendors.terms_accepted_at`; admins see acceptance beside KYC), **customer reviews & ratings** (1–5 stars + comment
on a completed order; aggregated per vendor via the `vendor_ratings` view and
shown on vendor selection, the vendor Reviews page, and admin — admins moderate
under Admin → Reviews), automatic instant payouts (see Automated payouts below), and tag release
on order close, and **vendor profile pages** (public `/v/<slug>`, `0031`):
every vendor gets a `slug` from its name the moment the row is created
(trigger `set_vendor_slug`; unique with -2/-3; kept on rename; admin-only to
change via `guard_vendor_columns`). Anyone — signed in or not — can open the
page; it reads `get_vendor_profile(slug)` (SECURITY DEFINER, granted to anon,
verified/pending vendors only) for name, location, hours, the KYC
"Verified business" badge, rating summary + recent reviews (first name +
initial) and the price list, with Open Graph tags for WhatsApp previews. Its
Order button goes to `/customer/order?vendor=<slug>` (signed-out visitors via
`/signup?next=…` / `/login?next=…` — `safeNext` in `src/lib/nav.ts` keeps
return paths same-site); that pre-selects the vendor and sets
`orders.via_vendor_link`. Vendors copy/share the link, send it on WhatsApp and
download a QR code at Vendor → My page (with orders-from-link stats); admins
see each link under Admin → Vendors. Links use `NEXT_PUBLIC_SITE_URL`.

**Stubbed, ready for keys:**
- Payments — `create-payment` picks the provider from
  `platform_settings.payment_provider` (Admin → Integrations): Paystack
  (`paystack-webhook`, `PAYSTACK_SECRET_KEY`) or Flutterwave
  (`flutterwave-webhook`, `FLUTTERWAVE_SECRET_KEY` + `FLUTTERWAVE_WEBHOOK_HASH`).
  Pay-on-delivery is optional per order. Dev path simulates a paid order via the
  service key. Handover PINs: a pickup PIN (rider collects) and a handover PIN
  (delivery/collection) are generated per order (`0010`, `confirm_pickup`).
- Automated payouts (Paystack Transfers) — a vendor sets their bank account at
  Vendor → Ledger → Payout account (`vendor_payout_accounts`, name resolved via
  Paystack `/bank/resolve`). Pay-on-delivery is paid in the app too (Pay now at
  the door), so every completed order's money is in the Paystack balance.
  Payouts are paid **immediately on reconciliation** (`0032`):
  `schedule_payout_if_ready` makes the payout due at completion + the admin
  hold window (`platform_settings.payout_delay_hours`, default 0, set on
  Admin → Fees & charges), and the `payouts_pay_when_due` trigger calls
  `process-payouts` for that payout via `request_payout_run` (pg_net + the
  Vault secrets). The hourly cron (`0019`) is the retry/hold-window sweep.
  Admin → Payouts **Release** (platform_admin only) calls `process-payouts`
  with `{payout_id, release: true}` + the service key to transfer a due or
  held payout now; without a Paystack key it only simulates in dev /
  `ALLOW_SIMULATED_PAYMENTS`. The function claims each payout (due/held →
  `processing`, so it's never sent twice), lazily creates the Paystack transfer
  recipient, checks balance, initiates the transfer (reference = payout id,
  idempotent); anything that blocks it puts the payout back to `due` with a
  `failure_reason`. The
  `paystack-webhook` settles `transfer.success` → `sent` and
  `transfer.failed`/`reversed` → back to `due` with a `failure_reason`. Needs
  Transfers enabled + OTP disabled on Paystack; test keys simulate the full path.
- Messaging — `supabase/functions/send-notification` has the event→rule→channel
  engine with working Resend email and WhatsApp Cloud API adapters (SMS is
  marked `not implemented`). Payload `{ event, order_id | user_id | ticket_id }`;
  rule recipient `admin` = every active platform_admin + support_agent,
  `vendor` = the order's vendor's active managers + attendants, `customer` =
  the order's/ticket's customer (email, and `profiles.phone` for WhatsApp).
  New orders alert admins + the vendor (`order_placed`, `0027`/`0028`) and send
  the customer `order_confirmed`, both fired from `customer/actions.ts →
  createOrder` via `notifyOrder`; order details are read from the DB.
  **Vendors can also create orders** for walk-in/phone customers at
  Vendor → Queue → New order (`vendor/actions.ts → createVendorOrder`): staff
  find the customer with `find_customer_for_vendor` (exact phone/email, staff
  only, `0030`) or add them (invite email when an email is given, else a
  phone-only account via the service key). `orders.created_by` is set by a
  trigger; vendor-entered orders notify the customer + admins only
  (`skip_recipients: ['vendor']`) and the alert shows who entered it. Support tickets alert admins:
  `ticket_opened` / `ticket_message` (`0023`/`0024`) fired from
  `customer/support/actions.ts` via `notifyTicket`; support replies notify the
  customer by email + WhatsApp (`ticket_reply`, `0025`/`0026`, fired from
  `admin/support/actions.ts → replyTicket`). Ticket details are read from the
  DB, not trusted from the caller. WhatsApp needs the
  `WHATSAPP_API_TOKEN` secret, the phone number ID and an approved template
  (one body variable `{{1}}`) set on Admin → Integrations. Email uses designed Ink &
  Ivory HTML templates in `src/lib/emails.ts` (one per event), mirrored to
  `supabase/functions/_shared/emails.ts` (keep both in sync). Every email header
  shows the brand icon + wordmark; the icon is `public/brand/mark-email.png`,
  loaded from `SITE_URL` (edge function) or `{{ .SiteURL }}` (auth templates).
  Branding everywhere is icon + wordmark: `components/ui/Logo.tsx` in the app
  shells, `src/lib/brandMark.ts` (embedded PNG) in PDF reports. Admins preview
  all templates at `/api/emails/preview`. Account emails (password changed,
  details updated, suspended, reactivated) are sent by the app via
  `src/lib/notify.ts → send-notification` with `user_id`. Sign-in emails that
  carry Supabase's one-time links (confirm sign-up, reset password, magic
  link, change email, invite, reauthentication) are Supabase Auth templates in
  the same design: `AUTH_EMAIL_TEMPLATES` in `emails.ts` → `npm run
  emails:auth` → `supabase/templates/*.html` (wired in `config.toml`; paste into
  the dashboard for the hosted project). Password screens: `/forgot-password`,
  `/reset-password`, `/account/password` (all roles).

## Good next tasks

- Implement the SMS adapter in `send-notification`.
- Call `send-notification` on the remaining order events (checked in, ready,
  out for delivery, payment received, closed) — order_placed/confirmed are wired.
- Invoice PDF generation + the `invoices` storage bucket.
- Item photo capture on check-in (bucket + policies already exist).
- Email the applicant on approve/reject, and the admin on a new application
  (wire `send-notification` with new events).
- Rider-facing notifications (SMS the assigned rider the code) once the SMS
  adapter lands.
- Tests: a Postgres test harness already proved the triggers; formalise it.

## Attribution for commits

```
Co-Authored-By: Claude <noreply@anthropic.com>
```
