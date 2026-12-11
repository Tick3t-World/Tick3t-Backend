CREATE TYPE "RetailGiftRedemptionStatus" AS ENUM ('pending','completed','cancelled');
CREATE TABLE "retail_gift_redemptions" (
 "id" TEXT PRIMARY KEY,
 "giftCardId" TEXT NOT NULL REFERENCES "gift_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "merchantId" TEXT NOT NULL,
 "branchId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "cashierId" TEXT NOT NULL,
 "amountMinor" INTEGER NOT NULL CHECK ("amountMinor" BETWEEN 1 AND 100000),
 "currency" TEXT NOT NULL CHECK ("currency" = 'USD'),
 "status" "RetailGiftRedemptionStatus" NOT NULL DEFAULT 'pending',
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "completedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("branchId","merchantId") REFERENCES "merchant_branches"("id","merchantId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "retail_gift_redemptions_customerId_status_idx" ON "retail_gift_redemptions"("customerId","status");
CREATE INDEX "retail_gift_redemptions_merchantId_status_idx" ON "retail_gift_redemptions"("merchantId","status");
