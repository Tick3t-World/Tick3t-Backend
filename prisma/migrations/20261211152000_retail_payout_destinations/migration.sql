CREATE TABLE "merchant_retail_payout_destinations" (
"merchantId" TEXT PRIMARY KEY REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
"provider" TEXT NOT NULL,
"providerAccountRef" TEXT NOT NULL UNIQUE,
"verifiedAt" TIMESTAMP(3),
"verifiedBy" TEXT,
"updatedAt" TIMESTAMP(3) NOT NULL,
CHECK (("verifiedAt" IS NULL) = ("verifiedBy" IS NULL))
);
