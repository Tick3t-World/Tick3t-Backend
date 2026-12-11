CREATE TYPE "MerchantRetailPayoutStatus" AS ENUM ('pending','approved','rejected','paid');
CREATE TABLE "merchant_retail_payouts" (
"id" TEXT PRIMARY KEY,
"merchantId" TEXT NOT NULL REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
"requestedBy" TEXT NOT NULL,
"requestKey" TEXT NOT NULL,
"amountMinor" INTEGER NOT NULL CHECK ("amountMinor" > 0),
"currency" TEXT NOT NULL DEFAULT 'USD' CHECK ("currency" = 'USD'),
"status" "MerchantRetailPayoutStatus" NOT NULL DEFAULT 'pending',
"reviewedBy" TEXT,
"reviewedAt" TIMESTAMP(3),
"providerReference" TEXT UNIQUE,
"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
UNIQUE ("merchantId","requestKey"),
CHECK ("status" <> 'paid' OR "providerReference" IS NOT NULL)
);
CREATE INDEX "merchant_retail_payouts_merchantId_status_idx" ON "merchant_retail_payouts"("merchantId","status");
