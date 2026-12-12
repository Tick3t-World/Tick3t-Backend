CREATE TABLE "merchant_staff_invitations" (
 "id" TEXT PRIMARY KEY,
 "merchantId" TEXT NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "invitedBy" TEXT NOT NULL,
 "email" TEXT NOT NULL,
 "role" "MerchantMemberRole" NOT NULL CHECK ("role" <> 'owner'),
 "branchIds" TEXT[] NOT NULL,
 "tokenHash" TEXT NOT NULL UNIQUE,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "acceptedAt" TIMESTAMP(3),
 "revokedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "merchant_staff_invitations_merchantId_email_idx" ON "merchant_staff_invitations"("merchantId","email");
