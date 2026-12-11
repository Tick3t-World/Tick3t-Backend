CREATE TABLE "retail_settlement_credits" (
 "redemptionId" TEXT PRIMARY KEY REFERENCES "retail_gift_redemptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "grossMinor" INTEGER NOT NULL CHECK ("grossMinor" BETWEEN 1 AND 100000),
 "feeMinor" INTEGER NOT NULL CHECK ("feeMinor" >= 0),
 "netMinor" INTEGER NOT NULL CHECK ("netMinor" >= 0),
 "currency" TEXT NOT NULL CHECK ("currency" = 'USD'),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK ("grossMinor" = "feeMinor" + "netMinor")
);
