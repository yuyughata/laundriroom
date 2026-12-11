-- 0070_shop_product_images.sql
-- ============================================================================
-- Multiple photos per shop product (0069). Add an `image_paths` gallery array;
-- `image_path` stays the cover (first image) so existing thumbnails, cards and
-- Open Graph previews keep working unchanged. Backfill the array from any
-- single photo already set.
-- ============================================================================
alter table shop_products add column if not exists image_paths text[] not null default '{}';

update shop_products
   set image_paths = array[image_path]
 where image_path is not null and image_path <> '' and image_paths = '{}';
