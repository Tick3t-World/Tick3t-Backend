ALTER TABLE "payouts" ADD COLUMN "requestKey" TEXT;
CREATE UNIQUE INDEX "payouts_recipientId_requestKey_key" ON "payouts"("recipientId", "requestKey");
