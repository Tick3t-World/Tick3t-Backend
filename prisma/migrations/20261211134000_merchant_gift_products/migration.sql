CREATE TYPE "MerchantGiftProductKind" AS ENUM ('stored_value','paid_voucher','promotional_voucher');
CREATE TYPE "MerchantGiftProductStatus" AS ENUM ('draft','published','archived');
CREATE TABLE "merchant_gift_products" (
 "id" TEXT PRIMARY KEY,
 "merchantId" TEXT NOT NULL REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "kind" "MerchantGiftProductKind" NOT NULL,
 "status" "MerchantGiftProductStatus" NOT NULL DEFAULT 'draft',
 "title" TEXT NOT NULL, "description" TEXT NOT NULL, "terms" TEXT NOT NULL,
 "brandColor" TEXT NOT NULL, "accentColor" TEXT NOT NULL,
 "currency" TEXT NOT NULL DEFAULT 'USD',
 "faceValueMinor" INTEGER, "salePriceMinor" INTEGER,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CHECK ("currency" = 'USD'),
 CHECK ("faceValueMinor" IS NULL OR "faceValueMinor" BETWEEN 100 AND 100000),
 CHECK ("salePriceMinor" IS NULL OR "salePriceMinor" BETWEEN 0 AND 100000),
 CHECK (("kind" = 'stored_value' AND "faceValueMinor" IS NOT NULL AND "salePriceMinor" IS NOT NULL AND "faceValueMinor" = "salePriceMinor") OR ("kind" = 'paid_voucher' AND "salePriceMinor" IS NOT NULL AND "salePriceMinor" > 0) OR ("kind" = 'promotional_voucher' AND "salePriceMinor" IS NOT NULL AND "salePriceMinor" = 0))
);
CREATE INDEX "merchant_gift_products_merchantId_status_idx" ON "merchant_gift_products"("merchantId","status");
CREATE INDEX "merchant_gift_products_status_kind_idx" ON "merchant_gift_products"("status","kind");
