ALTER TABLE "notifications" ADD COLUMN "dismissedAt" TIMESTAMP(3);
CREATE INDEX "notifications_userId_dismissedAt_createdAt_id_idx"
  ON "notifications"("userId", "dismissedAt", "createdAt", "id");
