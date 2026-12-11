CREATE TABLE "retail_voucher_campaigns" (
 "productId" TEXT PRIMARY KEY REFERENCES "merchant_gift_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "startsAt" TIMESTAMP(3) NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "maxClaims" INTEGER NOT NULL CHECK ("maxClaims" BETWEEN 1 AND 1000000),
 "claims" INTEGER NOT NULL DEFAULT 0,
 CHECK ("claims" BETWEEN 0 AND "maxClaims"),
 CHECK ("expiresAt" > "startsAt")
);
CREATE UNIQUE INDEX "retail_voucher_one_promo_per_purchaser" ON "retail_voucher_entitlements"("productId","purchaserId") WHERE "kind"='promotional_voucher';
