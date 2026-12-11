ALTER TABLE "retail_gift_redemptions" ADD COLUMN "presentationId" TEXT;
UPDATE "retail_gift_redemptions" SET "presentationId" = 'legacy:' || "id";
ALTER TABLE "retail_gift_redemptions" ALTER COLUMN "presentationId" SET NOT NULL;
CREATE UNIQUE INDEX "retail_gift_redemptions_presentationId_key" ON "retail_gift_redemptions"("presentationId");
