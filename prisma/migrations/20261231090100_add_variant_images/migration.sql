-- A photo can belong to one variant card. Removing the variant keeps the photo as a product photo.
ALTER TABLE "product_images" ADD COLUMN "product_variant_id" UUID;

CREATE INDEX "product_images_product_variant_id_idx" ON "product_images"("product_variant_id");

ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
