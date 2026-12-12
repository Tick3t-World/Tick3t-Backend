CREATE UNIQUE INDEX "merchant_artwork_id_merchantId_key" ON "merchant_artwork"("id","merchantId");
ALTER TABLE "merchant_gift_products" ADD COLUMN "logoArtworkId" TEXT, ADD COLUMN "backgroundArtworkId" TEXT;
ALTER TABLE "merchant_gift_products" ADD CONSTRAINT "merchant_gift_products_logoArtworkId_merchantId_fkey" FOREIGN KEY ("logoArtworkId","merchantId") REFERENCES "merchant_artwork"("id","merchantId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "merchant_gift_products" ADD CONSTRAINT "merchant_gift_products_backgroundArtworkId_merchantId_fkey" FOREIGN KEY ("backgroundArtworkId","merchantId") REFERENCES "merchant_artwork"("id","merchantId") ON DELETE RESTRICT ON UPDATE CASCADE;
