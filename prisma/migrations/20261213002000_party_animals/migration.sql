CREATE TABLE "party_invites" (
  "tokenHash" TEXT NOT NULL,
  "inviterId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  CONSTRAINT "party_invites_pkey" PRIMARY KEY ("tokenHash")
);
CREATE INDEX "party_invites_inviterId_idx" ON "party_invites" ("inviterId");

CREATE TABLE "party_connections" (
  "firstUserId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "secondUserId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "party_connections_pkey" PRIMARY KEY ("firstUserId", "secondUserId"),
  CONSTRAINT "party_connections_distinct_users" CHECK ("firstUserId" <> "secondUserId")
);
CREATE INDEX "party_connections_secondUserId_idx" ON "party_connections" ("secondUserId");

CREATE TABLE "party_event_shares" (
  "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "eventId" TEXT NOT NULL REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "party_event_shares_pkey" PRIMARY KEY ("userId", "eventId")
);
CREATE INDEX "party_event_shares_eventId_idx" ON "party_event_shares" ("eventId");
