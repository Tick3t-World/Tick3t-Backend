CREATE TABLE "smile_resale_checkouts" (
  "paymentId" TEXT PRIMARY KEY REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "listingId" TEXT NOT NULL REFERENCES "marketplace_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "sellerId" TEXT NOT NULL,
  "redirectUrl" TEXT,
  "resolvedAt" TIMESTAMP(3)
);
CREATE INDEX "smile_resale_checkouts_listingId_idx" ON "smile_resale_checkouts" ("listingId");
CREATE UNIQUE INDEX "smile_resale_checkouts_active_listing" ON "smile_resale_checkouts" ("listingId") WHERE "resolvedAt" IS NULL;
