CREATE TABLE "offline_conflict_reviews" (
"id" TEXT NOT NULL PRIMARY KEY,
"receiptId" TEXT NOT NULL REFERENCES "offline_scan_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
"reviewerId" TEXT NOT NULL,
"decision" TEXT NOT NULL,
"notes" TEXT NOT NULL,
"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "offline_conflict_reviews_receiptId_key" ON "offline_conflict_reviews"("receiptId");
