CREATE TABLE "offline_devices" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "staffId" TEXT NOT NULL REFERENCES "event_staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "publicKeyPem" TEXT NOT NULL,
  "keyFingerprint" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "offline_devices_staffId_keyFingerprint_key" ON "offline_devices"("staffId","keyFingerprint");
CREATE TABLE "offline_device_challenges" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "deviceId" TEXT NOT NULL REFERENCES "offline_devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "nonce" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "offline_device_challenges_nonce_key" ON "offline_device_challenges"("nonce");
CREATE INDEX "offline_device_challenges_deviceId_expiresAt_idx" ON "offline_device_challenges"("deviceId","expiresAt");
CREATE TABLE "offline_manifest_audits" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "deviceId" TEXT NOT NULL REFERENCES "offline_devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "keyId" TEXT NOT NULL,
  "envelopeHash" TEXT NOT NULL,
  "credentialCount" INTEGER NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "offline_manifest_audits_deviceId_expiresAt_idx" ON "offline_manifest_audits"("deviceId","expiresAt");
