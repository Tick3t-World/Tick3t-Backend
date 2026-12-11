CREATE TABLE "merchant_status_audits" (
 "id" TEXT PRIMARY KEY,
 "merchantId" TEXT NOT NULL REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "actorId" TEXT NOT NULL,
 "previousStatus" "MerchantStatus" NOT NULL,
 "newStatus" "MerchantStatus" NOT NULL,
 "reason" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "merchant_status_audits_merchantId_createdAt_idx" ON "merchant_status_audits"("merchantId","createdAt");
