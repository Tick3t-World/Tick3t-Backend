ALTER TABLE "marketplace_offers"
  ADD COLUMN "sellerId" TEXT,
  ADD COLUMN "sandboxAcceptedAt" TIMESTAMP(3);

UPDATE "marketplace_offers" AS offer
SET "sellerId" = listing."sellerId"
FROM "marketplace_listings" AS listing
WHERE offer."listingId" = listing.id AND offer."createdAt" >= listing."listedAt";

CREATE INDEX "marketplace_offers_sellerId_idx" ON "marketplace_offers"("sellerId");

ALTER TABLE "smile_resale_checkouts" ADD COLUMN "offerId" TEXT;
ALTER TABLE "smile_resale_checkouts" ADD CONSTRAINT "smile_resale_checkouts_offerId_fkey"
  FOREIGN KEY ("offerId") REFERENCES "marketplace_offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "smile_resale_checkouts_offerId_idx" ON "smile_resale_checkouts"("offerId");
