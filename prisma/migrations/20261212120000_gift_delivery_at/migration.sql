ALTER TABLE "gift_cards" ADD COLUMN "deliveryAt" TIMESTAMP(3);
CREATE INDEX "gift_cards_deliveryAt_idx" ON "gift_cards"("deliveryAt");
