CREATE TABLE "retail_voucher_requests" (
"id" TEXT PRIMARY KEY,
"voucherId" TEXT NOT NULL REFERENCES "retail_voucher_entitlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
"presentationId" TEXT NOT NULL UNIQUE,
"merchantId" TEXT NOT NULL,
"branchId" TEXT NOT NULL,
"cashierId" TEXT NOT NULL,
"customerId" TEXT NOT NULL,
"status" "RetailGiftRedemptionStatus" NOT NULL DEFAULT 'pending',
"expiresAt" TIMESTAMP(3) NOT NULL,
"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
FOREIGN KEY ("branchId","merchantId") REFERENCES "merchant_branches"("id","merchantId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "retail_voucher_requests_customerId_status_idx" ON "retail_voucher_requests"("customerId","status");
