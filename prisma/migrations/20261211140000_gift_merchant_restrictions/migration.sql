CREATE TABLE "gift_merchant_restrictions" (
 "giftCardId" TEXT NOT NULL REFERENCES "gift_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "merchantId" TEXT NOT NULL REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 PRIMARY KEY ("giftCardId","merchantId")
);
CREATE INDEX "gift_merchant_restrictions_merchantId_idx" ON "gift_merchant_restrictions"("merchantId");
