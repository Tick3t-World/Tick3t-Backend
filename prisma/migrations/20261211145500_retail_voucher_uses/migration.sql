CREATE TABLE "retail_voucher_uses" (
 "voucherId" TEXT PRIMARY KEY REFERENCES "retail_voucher_entitlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "presentationId" TEXT NOT NULL UNIQUE,
 "merchantId" TEXT NOT NULL,
 "branchId" TEXT NOT NULL,
 "cashierId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "grossMinor" INTEGER NOT NULL CHECK ("grossMinor" >= 0),
 "feeMinor" INTEGER NOT NULL CHECK ("feeMinor" >= 0),
 "netMinor" INTEGER NOT NULL CHECK ("netMinor" >= 0),
 "currency" TEXT NOT NULL CHECK ("currency" = 'USD'),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK ("grossMinor" = "feeMinor" + "netMinor"),
 FOREIGN KEY ("branchId","merchantId") REFERENCES "merchant_branches"("id","merchantId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "retail_voucher_uses_merchantId_createdAt_idx" ON "retail_voucher_uses"("merchantId","createdAt");
