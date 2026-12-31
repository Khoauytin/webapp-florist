import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { prisma } from "@/server/db/prisma";
import { AppError, NotFoundError } from "@/server/errors";
import { storage } from "@/server/storage";

const MAX_INPUT_BYTES = 8 * 1024 * 1024;
/** Per product photo set, and again per variant card. */
const MAX_IMAGES = 8;

/** Resize to at most 1200px on the long edge and store as WebP (keeps the 3:4 catalog shots). */
export async function processImage(input: Buffer): Promise<Buffer> {
  return sharp(input).rotate().resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
}

/** Adds a photo to the product, or to one of its variant cards when `variantId` is given. */
export async function addProductImage(productId: string, file: { bytes: Buffer; type: string }, variantId: string | null = null) {
  if (file.type && !file.type.startsWith("image/")) throw new AppError("Tệp phải là ảnh.");
  if (file.bytes.length > MAX_INPUT_BYTES) throw new AppError("Ảnh quá lớn (tối đa 8 MB).");
  const product = await prisma.product.findUnique({
    where: { id: productId },
    include: { images: { select: { productVariantId: true } }, variants: { select: { id: true } } },
  });
  if (!product) throw new NotFoundError("Không tìm thấy sản phẩm.");
  if (variantId && !product.variants.some((variant) => variant.id === variantId)) {
    throw new AppError("Biến thể này không còn. Hãy tải lại trang rồi thử lại.");
  }
  const inSet = product.images.filter((image) => image.productVariantId === variantId).length;
  if (inSet >= MAX_IMAGES) throw new AppError(variantId ? `Mỗi biến thể tối đa ${MAX_IMAGES} ảnh.` : `Mỗi sản phẩm tối đa ${MAX_IMAGES} ảnh.`);
  let webp: Buffer;
  try {
    webp = await processImage(file.bytes);
  } catch {
    throw new AppError("Không đọc được ảnh. Hãy thử ảnh JPG hoặc PNG khác.");
  }
  const key = `products/${productId}/${randomUUID()}.webp`;
  let url: string;
  try {
    ({ url } = await storage().put(key, webp, "image/webp"));
  } catch (error) {
    console.error("Image storage upload failed", error);
    throw new AppError("Không lưu được ảnh vào kho ảnh. Hãy thử lại sau ít phút.");
  }
  return prisma.productImage.create({
    data: {
      productId,
      productVariantId: variantId,
      storagePath: key,
      url,
      // The first photo of a product, whichever set it is in, becomes its thumbnail.
      isPrimary: product.images.length === 0,
      sortOrder: inSet,
    },
  });
}

/** Part of a photo to keep, as fractions (0 to 1) of its width and height. */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Crops a stored photo on the server: the phone only sends the frame, not the photo again.
 * The cropped photo gets a new file (so no cache shows the old one); the row keeps its place,
 * thumbnail flag and variant.
 */
export async function cropProductImage(imageId: string, rect: CropRect) {
  const values = [rect.x, rect.y, rect.width, rect.height];
  if (values.some((value) => !Number.isFinite(value) || value < 0 || value > 1) || rect.width <= 0 || rect.height <= 0) {
    throw new AppError("Khung cắt không hợp lệ.");
  }
  const image = await prisma.productImage.findUnique({ where: { id: imageId } });
  if (!image) throw new NotFoundError("Không tìm thấy ảnh.");

  let source: Buffer;
  try {
    source = await storage().read(image.storagePath);
  } catch (error) {
    console.error("Image storage read failed", error);
    throw new AppError("Không mở được ảnh gốc. Hãy thử lại sau ít phút.");
  }
  let webp: Buffer;
  try {
    const { width = 0, height = 0 } = await sharp(source).metadata();
    const left = Math.min(width - 1, Math.max(0, Math.round(rect.x * width)));
    const top = Math.min(height - 1, Math.max(0, Math.round(rect.y * height)));
    const w = Math.max(1, Math.min(width - left, Math.round(rect.width * width)));
    const h = Math.max(1, Math.min(height - top, Math.round(rect.height * height)));
    if (w < 20 || h < 20) throw new AppError("Phần ảnh giữ lại quá nhỏ. Hãy thu nhỏ bớt.");
    webp = await processImage(await sharp(source).extract({ left, top, width: w, height: h }).toBuffer());
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error("Image crop failed", error);
    throw new AppError("Không cắt được ảnh này.");
  }

  const key = `products/${image.productId}/${randomUUID()}.webp`;
  let url: string;
  try {
    ({ url } = await storage().put(key, webp, "image/webp"));
  } catch (error) {
    console.error("Image storage upload failed", error);
    throw new AppError("Không lưu được ảnh vào kho ảnh. Hãy thử lại sau ít phút.");
  }
  await prisma.productImage.update({ where: { id: imageId }, data: { storagePath: key, url } });
  try {
    await storage().remove(image.storagePath);
  } catch (error) {
    // The new photo is saved; an old file left behind only costs storage.
    console.error("Old image file could not be removed", error);
  }
  return image.productId;
}

export async function setPrimaryImage(imageId: string) {
  const image = await prisma.productImage.findUnique({ where: { id: imageId } });
  if (!image) throw new NotFoundError("Không tìm thấy ảnh.");
  await prisma.$transaction(async (tx) => {
    await tx.productImage.updateMany({ where: { productId: image.productId, isPrimary: true }, data: { isPrimary: false } });
    await tx.productImage.update({ where: { id: imageId }, data: { isPrimary: true } });
  });
  return image.productId;
}

export async function removeProductImage(imageId: string) {
  const image = await prisma.productImage.findUnique({ where: { id: imageId } });
  if (!image) throw new NotFoundError("Không tìm thấy ảnh.");
  // Keep the row available for retry when the external storage operation fails.
  await storage().remove(image.storagePath);
  await prisma.$transaction(async (tx) => {
    await tx.productImage.delete({ where: { id: imageId } });
    if (image.isPrimary) {
      // Prefer a product photo over a variant photo as the new thumbnail.
      const next = await tx.productImage.findFirst({
        where: { productId: image.productId },
        orderBy: [{ productVariantId: { sort: "asc", nulls: "first" } }, { sortOrder: "asc" }],
      });
      if (next) await tx.productImage.update({ where: { id: next.id }, data: { isPrimary: true } });
    }
  });
  return image.productId;
}
