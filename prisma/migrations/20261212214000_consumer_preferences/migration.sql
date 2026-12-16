CREATE TABLE "organizer_follows" (
  "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "organizerId" TEXT NOT NULL REFERENCES "organizer_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organizer_follows_pkey" PRIMARY KEY ("userId", "organizerId")
);
CREATE INDEX "organizer_follows_organizerId_idx" ON "organizer_follows" ("organizerId");

CREATE TABLE "saved_events" (
  "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "eventId" TEXT NOT NULL REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "saved_events_pkey" PRIMARY KEY ("userId", "eventId")
);
CREATE INDEX "saved_events_eventId_idx" ON "saved_events" ("eventId");

ALTER TYPE "NotificationType" ADD VALUE 'event_published';

ALTER TABLE "profiles"
  ADD COLUMN "bannerUrl" TEXT,
  ADD COLUMN "notificationPreferences" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "socialHandles" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "primarySocial" TEXT;

ALTER TABLE "organizer_profiles" ADD COLUMN "eventDraft" JSONB;
