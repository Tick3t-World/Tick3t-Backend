CREATE TABLE "gift_cards" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "paymentId" TEXT NOT NULL UNIQUE REFERENCES "payments"("id") ON DELETE RESTRICT,
 "purchaserId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
 "recipientEmail" TEXT NOT NULL,
 "ownerId" TEXT REFERENCES "users"("id") ON DELETE RESTRICT,
 "codeHash" TEXT NOT NULL UNIQUE,
 "currency" TEXT NOT NULL,
 "originalMinor" INTEGER NOT NULL CHECK ("originalMinor" > 0),
 "balanceMinor" INTEGER NOT NULL CHECK ("balanceMinor" >= 0 AND "balanceMinor" <= "originalMinor"),
 "scope" TEXT NOT NULL,
 "organizerId" TEXT REFERENCES "organizer_profiles"("id") ON DELETE RESTRICT,
 "eventId" TEXT REFERENCES "events"("id") ON DELETE RESTRICT,
 "design" TEXT NOT NULL,
 "message" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "expiresAt" TIMESTAMP(3),
 "revokedAt" TIMESTAMP(3),
 CONSTRAINT "gift_scope_check" CHECK (("scope" = 'universal' AND "organizerId" IS NULL AND "eventId" IS NULL) OR ("scope" = 'organizer' AND "organizerId" IS NOT NULL AND "eventId" IS NULL) OR ("scope" = 'event' AND "eventId" IS NOT NULL AND "organizerId" IS NOT NULL))
);
CREATE INDEX "gift_cards_ownerId_idx" ON "gift_cards"("ownerId");
CREATE INDEX "gift_cards_purchaserId_idx" ON "gift_cards"("purchaserId");
CREATE TABLE "gift_card_entries" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "giftCardId" TEXT NOT NULL REFERENCES "gift_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "operationKey" TEXT NOT NULL UNIQUE,
 "deltaMinor" INTEGER NOT NULL,
 "kind" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "gift_card_entries_giftCardId_createdAt_idx" ON "gift_card_entries"("giftCardId","createdAt");
