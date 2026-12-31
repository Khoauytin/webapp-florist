/**
 * One gallery for the public sheet: the product photos first, then each variant's photos in card
 * order. Each variant gets the index of its first photo so picking it can jump there.
 */
export function catalogGallery<V extends { id: string }>(images: { url: string; productVariantId: string | null }[], variants: V[]) {
  const urls = images.filter((image) => !image.productVariantId).map((image) => image.url);
  const withIndex = variants.map((variant) => {
    const own = images.filter((image) => image.productVariantId === variant.id).map((image) => image.url);
    const imageIndex = own.length ? urls.length : null;
    urls.push(...own);
    return { ...variant, imageIndex };
  });
  return { images: urls, variants: withIndex };
}
