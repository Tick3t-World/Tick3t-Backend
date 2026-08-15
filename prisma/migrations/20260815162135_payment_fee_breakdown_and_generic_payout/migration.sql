-- ───────────────────────────────────────────────────────────────────────────
-- Migration: payment fee breakdown + generic payout recipient
--
-- payouts: staged rename of organizerId → recipientId + new recipientType column
--   1. Add new columns as nullable
--   2. Backfill from organizerId (all historical rows are organizer type)
--   3. Drop old FK and index
--   4. Enforce NOT NULL
--   5. Drop old column
--
-- payments: new nullable columns for fee breakdown
--   6. Add platformFeeAmount / recipientId / recipientAmount
--   7. Backfill from event.organizerId for completed primary sales
--   8. Backfill from ticket_transfers seller for completed resale payments
-- ───────────────────────────────────────────────────────────────────────────

-- CreateEnum
CREATE TYPE "PayoutRecipientType" AS ENUM ('organizer', 'seller');

-- Step 1: Add new payout columns nullable so existing rows are not rejected
ALTER TABLE "payouts" ADD COLUMN "recipientId"   TEXT;
ALTER TABLE "payouts" ADD COLUMN "recipientType" "PayoutRecipientType";
ALTER TABLE "payouts" ADD COLUMN "tonTxHash"     TEXT;

-- Step 2: Backfill — all pre-existing payouts were created for organizers
UPDATE "payouts"
SET    "recipientId"   = "organizerId",
       "recipientType" = 'organizer'
WHERE  "organizerId" IS NOT NULL;

-- Step 3: Drop old FK and index before altering/dropping the column
ALTER TABLE "payouts" DROP CONSTRAINT IF EXISTS "payouts_organizerId_fkey";
DROP INDEX  IF EXISTS "payouts_organizerId_idx";

-- Step 4: Enforce NOT NULL now that every row has been backfilled
ALTER TABLE "payouts" ALTER COLUMN "recipientId"   SET NOT NULL;
ALTER TABLE "payouts" ALTER COLUMN "recipientType" SET NOT NULL;

-- Step 5: Drop the old column
ALTER TABLE "payouts" DROP COLUMN "organizerId";

-- Step 6: Add fee-breakdown columns to payments (all nullable — populated at confirmation)
ALTER TABLE "payments"
  ADD COLUMN "platformFeeAmount" DECIMAL(10,2),
  ADD COLUMN "recipientAmount"   DECIMAL(10,2),
  ADD COLUMN "recipientId"       TEXT;

-- Step 7: Backfill completed primary ticket-sale payments from event.organizerId
-- These are payments that have an eventId (primary sales, not marketplace resales).
UPDATE "payments" p
SET    "recipientId"       = e."organizerId",
       "recipientAmount"   = ROUND(p."amount" * 0.95, 2),
       "platformFeeAmount" = ROUND(p."amount" * 0.05, 2)
FROM   "events" e
WHERE  p."eventId" = e."id"
  AND  p."status"  = 'completed'
  AND  p."recipientId" IS NULL;

-- Step 8: Backfill completed resale payments from ticket_transfers
-- Strict 1:1 enforcement on BOTH sides:
--   - Exactly one completed sale transfer for (buyer, price)
--   - Exactly one completed resale payment for (buyer, amount)
-- Any row with multiple matches on either side is left NULL for admin reconciliation.
WITH transfer_counts AS (
  SELECT
    tt."toUserId",
    tt."fromUserId",
    tt."salePrice",
    COUNT(*) OVER (PARTITION BY tt."toUserId", tt."salePrice") AS xfer_count
  FROM "ticket_transfers" tt
  WHERE tt."transferType" = 'sale'
    AND tt."status"       = 'completed'
    AND tt."fromUserId"   IS NOT NULL
),
unique_transfers AS (
  SELECT "toUserId", "fromUserId", "salePrice"
  FROM   transfer_counts
  WHERE  xfer_count = 1
),
payment_counts AS (
  SELECT
    p."id"     AS payment_id,
    p."userId",
    p."amount",
    COUNT(*) OVER (PARTITION BY p."userId", p."amount") AS pay_count
  FROM "payments" p
  WHERE p."status"      = 'completed'
    AND p."eventId"     IS NULL
    AND p."recipientId" IS NULL
),
unique_payments AS (
  SELECT payment_id, "userId", "amount"
  FROM   payment_counts
  WHERE  pay_count = 1
)
UPDATE "payments" p
SET    "recipientId"       = ut."fromUserId",
       "recipientAmount"   = ROUND(p."amount" * 0.95, 2),
       "platformFeeAmount" = ROUND(p."amount" * 0.05, 2)
FROM   unique_transfers ut
JOIN   unique_payments  up ON up."userId" = ut."toUserId"
                           AND up."amount" = ut."salePrice"
WHERE  p."id" = up.payment_id;

-- Indexes
CREATE INDEX "payments_recipientId_idx" ON "payments"("recipientId");
CREATE INDEX "payouts_recipientId_idx"  ON "payouts"("recipientId");

-- Foreign keys
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_recipientId_fkey"
  FOREIGN KEY ("recipientId") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payouts"
  ADD CONSTRAINT "payouts_recipientId_fkey"
  FOREIGN KEY ("recipientId") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
