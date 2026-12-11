CREATE TABLE "retail_voucher_entitlements" (
"id" TEXT PRIMARY KEY,
"productId" TEXT NOT NULL REFERENCES "merchant_gift_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
"paymentId" TEXT UNIQUE REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
"purchaserId" TEXT NOT NULL,
"recipientEmail" TEXT NOT NULL,
"ownerId" TEXT,
"productSnapshot" JSONB NOT NULL,
"kind" "MerchantGiftProductKind" NOT NULL,
"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
"redeemedAt" TIMESTAMP(3),
CHECK (("kind"='paid_voucher' AND "paymentId" IS NOT NULL) OR ("kind"='promotional_voucher' AND "paymentId" IS NULL))
);
CREATE INDEX "retail_voucher_entitlements_ownerId_idx" ON "retail_voucher_entitlements"("ownerId");
CREATE INDEX "retail_voucher_entitlements_recipientEmail_idx" ON "retail_voucher_entitlements"("recipientEmail");
