CREATE TYPE "GiftDiscoveryCategory" AS ENUM ('events', 'dining', 'shopping', 'wellness', 'travel', 'other');
ALTER TABLE "merchant_gift_products" ADD COLUMN "category" "GiftDiscoveryCategory" NOT NULL DEFAULT 'other';
CREATE INDEX "merchant_gift_products_status_category_idx" ON "merchant_gift_products"("status", "category");
