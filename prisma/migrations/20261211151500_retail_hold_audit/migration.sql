CREATE TABLE "retail_funding_hold_audits" (
"id" TEXT PRIMARY KEY,
"paymentId" TEXT NOT NULL REFERENCES "retail_funding_holds"("paymentId") ON DELETE RESTRICT ON UPDATE CASCADE,
"actorId" TEXT NOT NULL,
"action" TEXT NOT NULL CHECK ("action" IN ('hold','release')),
"reason" TEXT NOT NULL,
"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "retail_funding_hold_audits_paymentId_createdAt_idx" ON "retail_funding_hold_audits"("paymentId","createdAt");
