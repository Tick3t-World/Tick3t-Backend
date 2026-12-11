CREATE TYPE "MerchantStatus" AS ENUM ('pending', 'verified', 'suspended');
CREATE TYPE "MerchantMemberRole" AS ENUM ('owner', 'manager', 'cashier');
CREATE TABLE "merchants" (
 "id" TEXT PRIMARY KEY, "legalName" TEXT NOT NULL, "displayName" TEXT NOT NULL,
 "country" TEXT NOT NULL, "status" "MerchantStatus" NOT NULL DEFAULT 'pending',
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "merchant_members" (
 "id" TEXT PRIMARY KEY, "merchantId" TEXT NOT NULL REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "role" "MerchantMemberRole" NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX "merchant_members_merchantId_userId_key" ON "merchant_members"("merchantId","userId");
CREATE INDEX "merchant_members_userId_active_idx" ON "merchant_members"("userId","active");
CREATE TABLE "merchant_branches" (
 "id" TEXT PRIMARY KEY, "merchantId" TEXT NOT NULL REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "name" TEXT NOT NULL, "address" TEXT NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "merchant_branches_merchantId_active_idx" ON "merchant_branches"("merchantId","active");
