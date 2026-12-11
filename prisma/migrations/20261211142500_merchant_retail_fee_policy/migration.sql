CREATE TABLE "merchant_retail_fee_policies" (
 "merchantId" TEXT PRIMARY KEY REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "basisPoints" INTEGER NOT NULL CHECK ("basisPoints" BETWEEN 0 AND 10000),
 "updatedBy" TEXT NOT NULL,
 "updatedAt" TIMESTAMP(3) NOT NULL
);
