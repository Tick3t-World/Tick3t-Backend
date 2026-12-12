CREATE TABLE "promotional_vouchers" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "codeHash" TEXT NOT NULL UNIQUE,
 "currency" TEXT NOT NULL,
 "fixedMinor" INTEGER,
 "percentageBps" INTEGER,
 "organizerId" TEXT REFERENCES "organizer_profiles"("id") ON DELETE RESTRICT,
 "eventId" TEXT REFERENCES "events"("id") ON DELETE RESTRICT,
 "startsAt" TIMESTAMP(3) NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "maxUses" INTEGER NOT NULL,
 "uses" INTEGER NOT NULL DEFAULT 0,
 "disabledAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "voucher_discount_check" CHECK (("fixedMinor" IS NOT NULL AND "fixedMinor" > 0 AND "percentageBps" IS NULL) OR ("fixedMinor" IS NULL AND "percentageBps" IS NOT NULL AND "percentageBps" BETWEEN 1 AND 10000)),
 CONSTRAINT "voucher_usage_check" CHECK ("maxUses" > 0 AND "uses" BETWEEN 0 AND "maxUses"),
 CONSTRAINT "voucher_dates_check" CHECK ("expiresAt" > "startsAt")
);
CREATE TABLE "voucher_redemptions" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "voucherId" TEXT NOT NULL REFERENCES "promotional_vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
 "paymentId" TEXT NOT NULL UNIQUE REFERENCES "payments"("id") ON DELETE RESTRICT,
 "discountMinor" INTEGER NOT NULL CHECK ("discountMinor" > 0),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("voucherId", "userId")
);
