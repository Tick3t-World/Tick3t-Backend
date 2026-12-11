CREATE TABLE "merchant_artwork" (
 "id" TEXT PRIMARY KEY,
 "merchantId" TEXT NOT NULL REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "publicId" TEXT NOT NULL UNIQUE,
 "url" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "merchant_artwork_merchantId_createdAt_idx" ON "merchant_artwork"("merchantId","createdAt");
