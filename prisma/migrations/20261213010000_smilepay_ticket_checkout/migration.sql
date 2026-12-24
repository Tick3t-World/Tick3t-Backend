ALTER TYPE "PaymentMethod" ADD VALUE 'smilepay_zw';

CREATE TABLE "smile_ticket_checkouts" (
  "paymentId" TEXT NOT NULL REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "eventId" TEXT NOT NULL REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "ticketTierId" TEXT NOT NULL REFERENCES "ticket_tiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "quantity" INTEGER NOT NULL CHECK ("quantity" BETWEEN 1 AND 10),
  "redirectUrl" TEXT,
  "releasedAt" TIMESTAMP(3),
  CONSTRAINT "smile_ticket_checkouts_pkey" PRIMARY KEY ("paymentId")
);
CREATE INDEX "smile_ticket_checkouts_eventId_idx" ON "smile_ticket_checkouts" ("eventId");
