CREATE TABLE "offline_scan_receipts" (
"id" TEXT NOT NULL PRIMARY KEY,
"manifestId" TEXT NOT NULL REFERENCES "offline_manifest_audits"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
"clientScanId" TEXT NOT NULL,
"credentialHash" TEXT NOT NULL,
"capturedAt" TIMESTAMP(3) NOT NULL,
"receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
"outcome" TEXT NOT NULL,
"reason" TEXT,
"ticketId" TEXT
);
CREATE UNIQUE INDEX "offline_scan_receipts_manifestId_clientScanId_key" ON "offline_scan_receipts"("manifestId","clientScanId");
CREATE INDEX "offline_scan_receipts_ticketId_idx" ON "offline_scan_receipts"("ticketId");
