ALTER TABLE "gift_cards" DROP CONSTRAINT "gift_scope_check";
ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_scope_check" CHECK (
 ("scope" IN ('universal','multi_store') AND "organizerId" IS NULL AND "eventId" IS NULL)
 OR ("scope" = 'organizer' AND "organizerId" IS NOT NULL AND "eventId" IS NULL)
 OR ("scope" = 'event' AND "eventId" IS NOT NULL AND "organizerId" IS NOT NULL)
);
