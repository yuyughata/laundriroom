-- ═══════════════════════════════════════════════════════════════════════════
-- 0067 — Notify the customer when staff confirm the total (0066).
-- Fired from the vendor "Confirm total" action with { event: 'order_priced',
-- order_id }. Email uses the designed template in emails.ts; WhatsApp uses the
-- plain template below. track_url is the customer's order page (pay + invoice).
-- ═══════════════════════════════════════════════════════════════════════════

insert into notification_rules (event, channels, fallback_order, recipients, enabled)
select 'order_priced', '{email,whatsapp}'::notif_channel[], '{whatsapp,email}'::notif_channel[], '{customer}'::text[], true
where not exists (select 1 from notification_rules where event = 'order_priced');

insert into notification_templates (event, channel, subject, body)
select 'order_priced', 'email',
       'Your laundriroom order {{order_code}} total is ready — ₦{{total}}',
       'Hi {{customer_name}}, your order {{order_code}} has been checked in and the total is ₦{{total}}. Review your items, pay and download your invoice: {{track_url}}'
where not exists (select 1 from notification_templates where event = 'order_priced' and channel = 'email');

insert into notification_templates (event, channel, subject, body)
select 'order_priced', 'whatsapp', null,
       'laundriroom: order {{order_code}} is checked in. Total ₦{{total}}. Review & pay in the app: {{track_url}}'
where not exists (select 1 from notification_templates where event = 'order_priced' and channel = 'whatsapp');
