CREATE TABLE "event_ticket_designs" (
  "eventId" TEXT PRIMARY KEY REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "artwork" BYTEA NOT NULL,
  "design" JSONB NOT NULL
);
