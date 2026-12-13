CREATE TABLE "support_messages" (
  "id" SERIAL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "authorId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "clientKey" TEXT NOT NULL,
  "fromStaff" BOOLEAN NOT NULL,
  "topic" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "support_messages_authorId_clientKey_key" ON "support_messages"("authorId","clientKey");
CREATE INDEX "support_messages_userId_id_idx" ON "support_messages"("userId","id");
