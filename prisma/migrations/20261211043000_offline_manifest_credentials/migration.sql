CREATE TABLE "offline_manifest_credentials" (
"manifestId" TEXT NOT NULL REFERENCES "offline_manifest_audits"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
"credentialHash" TEXT NOT NULL,
"ticketId" TEXT NOT NULL,
PRIMARY KEY ("manifestId","credentialHash")
);
