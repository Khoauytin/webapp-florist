import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/prisma";
import {
  archiveProduct,
  createCategory,
  createProduct,
  deleteCategory,
  deleteProduct,
  previewProductCode,
  publicCatalog,
  quickUpdate,
  searchOrderableProducts,
  setCategoryVisible,
  setProductVisible,
  updateCategory,
  updateProduct,
} from "@/server/services/catalog.service";
import { createOrder, getOrder, todoSummary, topSellingProducts, updateOrder, changeStatus } from "@/server/services/orders.service";
import { updateShopSettings } from "@/server/services/settings.service";
import { addProductImage, cropProductImage, removeProductImage } from "@/server/services/images.service";
import sharp from "sharp";
import { readLocal, storage } from "@/server/storage";
import { makeCategory, makeProduct, orderInput, resetDb } from "./helpers";

afterAll(() => prisma.$disconnect());
beforeEach(() => resetDb());

const base = { price: 300000, isVisible: true };

describe("automatic product codes", () => {
  it("continues after the highest imported code of the prefix", async () => {
    const bo = await makeCategory("Hoa bó", "BO");
    await makeProduct(bo.id, { code: "BO-054" });
    await makeProduct(bo.id, { code: "BO-007" });
    expect(await previewProductCode(bo.id)).toBe("BO-055");
    const p = await createProduct({ ...base, name: "Bó mới", categoryId: bo.id });
    expect(p.code).toBe("BO-055");
    expect((await createProduct({ ...base, name: "Bó mới 2", categoryId: bo.id })).code).toBe("BO-056");
  });

  it("never hands out the same code to products created at the same time", async () => {
    const bo = await makeCategory("Hoa bó", "BO");
    const created = await Promise.all(Array.from({ length: 8 }, (_, i) => createProduct({ ...base, name: `Mẫu ${i}`, categoryId: bo.id })));
    expect(new Set(created.map((p) => p.code)).size).toBe(8);
  });

  it("keeps the code when the product moves to another category, and new prefixes apply only to new products", async () => {
    const bo = await makeCategory("Hoa bó", "BO");
    const hop = await makeCategory("Hoa hộp", "HOP");
    const p = await createProduct({ ...base, name: "Bó", categoryId: bo.id });
    const moved = await updateProduct(p.id, { ...base, name: "Bó", categoryId: hop.id });
    expect(moved.code).toBe("BO-001");
    await updateCategory(bo.id, { name: "Hoa bó", codePrefix: "BOQ", isVisible: true });
    expect((await createProduct({ ...base, name: "Bó 2", categoryId: bo.id })).code).toBe("BOQ-001");
  });

  it("validates category prefixes and keeps them unique", async () => {
    await createCategory({ name: "Hoa cưới", codePrefix: "hc" });
    await expect(createCategory({ name: "Hoa chậu", codePrefix: "HC" })).rejects.toThrow(/Tiền tố HC/);
    await expect(createCategory({ name: "Hoa khác", codePrefix: "H-1" })).rejects.toThrow();
  });
});

describe("visibility on the public site", () => {
  it("hides hidden products, hidden categories and empty categories", async () => {
    const bo = await makeCategory("Hoa bó", "BO");
    const gio = await makeCategory("Hoa giỏ", "GIO");
    const ld = await makeCategory("Hoa lồng đèn", "LD");
    const a = await makeProduct(bo.id, { name: "Hiện" });
    const b = await makeProduct(bo.id, { name: "Ẩn" });
    await makeProduct(gio.id, { name: "Trong danh mục ẩn" });
    await setProductVisible(b.id, false);
    await setCategoryVisible(gio.id, false);
    const cat = await publicCatalog();
    expect(cat.map((c) => c.name)).toEqual(["Hoa bó"]);
    expect(cat[0].products.map((p) => p.id)).toEqual([a.id]);
    expect(ld.id).toBeTruthy();
  });

  it("filters order products by category while keeping hidden and unpriced products selectable", async () => {
    const bo = await makeCategory("Hoa bó", "BO");
    const hop = await makeCategory("Hoa hộp", "HOP");
    const visible = await makeProduct(bo.id, { name: "Bó pastel" });
    const hidden = await makeProduct(bo.id, { name: "Bó đang ẩn", isVisible: false, price: null });
    await makeProduct(hop.id, { name: "Hộp hoa" });

    const rows = await searchOrderableProducts("", { categoryId: bo.id });

    expect(rows.map((p) => p.id)).toEqual([visible.id, hidden.id]);
    expect(rows[1].price).toBeNull();
  });

  it("quick edit saves names, prices and visibility together", async () => {
    const bo = await makeCategory();
    const p = await makeProduct(bo.id, { price: null, name: "Hoa bó 01" });
    await quickUpdate([{ id: p.id, name: "Bó hồng pastel", price: 350000, isVisible: false }]);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ name: "Bó hồng pastel", price: 350000, isVisible: false });
    await expect(quickUpdate([{ id: p.id, name: " ", price: 1, isVisible: true }])).rejects.toThrow();
  });

  it("stores ordered variant cards, uses their first price, and protects the hidden main price", async () => {
    const bo = await makeCategory();
    const product = await createProduct({
      name: "Bó gấu",
      categoryId: bo.id,
      price: 300000,
      isVisible: true,
      variants: [
        { name: "3 gấu", price: 490000 },
        { name: "5 gấu", price: 650000 },
      ],
    });

    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({ price: null });
    const created = await prisma.productVariant.findMany({ where: { productId: product.id }, orderBy: { sortOrder: "asc" } });
    expect(created.map((variant) => [variant.name, variant.price, variant.sortOrder])).toEqual([
      ["3 gấu", 490000, 0],
      ["5 gấu", 650000, 1],
    ]);

    const publicProduct = (await publicCatalog())[0].products[0];
    expect(publicProduct.variants.map((variant) => variant.name)).toEqual(["3 gấu", "5 gấu"]);
    expect((await searchOrderableProducts(product.code))[0].variants[0]).toMatchObject({ name: "3 gấu", price: 490000 });

    await prisma.product.update({ where: { id: product.id }, data: { price: 999 } });
    await quickUpdate([{ id: product.id, name: "Bó gấu mới", price: 1, isVisible: false }]);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({ name: "Bó gấu mới", price: null, isVisible: false });

    await updateProduct(product.id, {
      name: "Bó gấu mới",
      categoryId: bo.id,
      price: 123,
      isVisible: true,
      variants: [
        { id: created[1].id, name: "5 gấu", price: 690000 },
        { name: "1 gấu", price: 390000 },
      ],
    });
    const updated = await prisma.productVariant.findMany({ where: { productId: product.id }, orderBy: { sortOrder: "asc" } });
    expect(updated.map((variant) => [variant.id, variant.name, variant.price])).toEqual([
      [created[1].id, "5 gấu", 690000],
      [expect.any(String), "1 gấu", 390000],
    ]);
    expect(await prisma.productVariant.findUnique({ where: { id: created[0].id } })).toBeNull();
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).price).toBeNull();

    await updateProduct(product.id, { name: "Bó gấu mới", categoryId: bo.id, price: 420000, isVisible: true, variants: [] });
    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({ price: 420000 });
    expect(await prisma.productVariant.count({ where: { productId: product.id } })).toBe(0);
  });

  it("keeps archiving separate from permanent deletion", async () => {
    const category = await makeCategory();
    const product = await makeProduct(category.id);

    await archiveProduct(product.id);

    expect(await prisma.product.findUnique({ where: { id: product.id } })).toMatchObject({ isArchived: true, isVisible: false });
    expect(await searchOrderableProducts(product.code)).toEqual([]);
    expect((await publicCatalog()).flatMap((c) => c.products).map((p) => p.id)).not.toContain(product.id);
  });
});

describe("hard delete catalog data", () => {
  it("deletes an unused product together with its image rows and stored files", async () => {
    const category = await makeCategory();
    const product = await makeProduct(category.id, { isVisible: false });
    const storagePath = `products/${product.id}/delete-test.webp`;
    const { url } = await storage().put(storagePath, Buffer.from("test image"), "image/webp");
    const image = await prisma.productImage.create({ data: { productId: product.id, storagePath, url, isPrimary: true } });

    try {
      await deleteProduct(product.id);

      expect(await prisma.product.findUnique({ where: { id: product.id } })).toBeNull();
      expect(await prisma.productImage.findUnique({ where: { id: image.id } })).toBeNull();
      await expect(readLocal(storagePath)).rejects.toThrow();
    } finally {
      await storage().remove(storagePath);
    }
  });

  it("keeps product data available for retry when stored files cannot be removed", async () => {
    const category = await makeCategory();
    const product = await makeProduct(category.id, { isVisible: false });
    const storagePath = `products/${product.id}/retry-delete.webp`;
    const image = await prisma.productImage.create({ data: { productId: product.id, storagePath, url: `/api/files/${storagePath}`, isPrimary: true } });
    const remove = vi.spyOn(storage(), "remove").mockRejectedValueOnce(new Error("Storage unavailable"));

    try {
      await expect(deleteProduct(product.id)).rejects.toThrow("Storage unavailable");
      expect(await prisma.product.findUnique({ where: { id: product.id } })).not.toBeNull();
      expect(await prisma.productImage.findUnique({ where: { id: image.id } })).not.toBeNull();
    } finally {
      remove.mockRestore();
    }
  });

  it("deletes a product that was ordered and keeps the order lines from their snapshots", async () => {
    const category = await makeCategory();
    const product = await makeProduct(category.id, { name: "Bó hồng", price: 300000 });
    const variantProduct = await createProduct({ ...base, name: "Hộp gấu", categoryId: category.id, variants: [{ name: "3 gấu", price: 450000 }] });
    const order = await createOrder(orderInput([{ productId: product.id, qty: 2 }, { productId: variantProduct.id, qty: 1 }]));

    await deleteProduct(product.id);
    await deleteProduct(variantProduct.id);

    expect(await prisma.product.findUnique({ where: { id: product.id } })).toBeNull();
    const kept = await getOrder(order.id);
    expect(kept?.items.map((i) => [i.productId, i.productVariantId, i.nameSnapshot, i.variantNameSnapshot, i.unitPriceSnapshot, i.qty])).toEqual([
      [null, null, "Bó hồng", null, 300000, 2],
      [null, null, "Hộp gấu", "3 gấu", 450000, 1],
    ]);
    expect(kept?.total).toBe(1050000);

    // The order can still be edited: old lines keep their snapshot.
    await updateOrder(order.id, orderInput(kept!.items.map((i) => ({ id: i.id, productId: i.productId, qty: i.qty + 1 }))));
    expect((await getOrder(order.id))?.total).toBe(3 * 300000 + 2 * 450000);

    // A new line cannot point at the deleted product.
    await expect(createOrder(orderInput([{ productId: product.id, qty: 1 }]))).rejects.toThrow(/không còn bán/);

    // Summaries keep counting the deleted product by its code snapshot.
    expect((await todoSummary("2026-10-27", "2026-10-27")).products.map((p) => [p.code, p.qty])).toEqual([
      [product.code, 3],
      [variantProduct.code, 2],
    ]);
    await changeStatus(order.id, "next");
    await changeStatus(order.id, "next");
    expect((await topSellingProducts()).map((p) => [p.code, p.name, p.quantity])).toEqual([
      [product.code, "Bó hồng", 3],
      [variantProduct.code, "Hộp gấu", 2],
    ]);

    // With its products gone, the category can be deleted too.
    await deleteCategory(category.id);
  });

  it("keeps categories that still contain products", async () => {
    const category = await makeCategory();
    await makeProduct(category.id);
    await expect(deleteCategory(category.id)).rejects.toThrow(/còn 1 sản phẩm/);
  });

  it("deletes an empty category", async () => {
    const category = await makeCategory();
    await deleteCategory(category.id);
    expect(await prisma.category.findUnique({ where: { id: category.id } })).toBeNull();
  });

  it("keeps a category that contains only archived products", async () => {
    const category = await makeCategory();
    const product = await makeProduct(category.id);
    await prisma.product.update({ where: { id: product.id }, data: { isArchived: true } });

    await expect(deleteCategory(category.id)).rejects.toThrow(/còn 1 sản phẩm/);
    expect(await prisma.category.findUnique({ where: { id: category.id } })).not.toBeNull();
  });
});

describe("variant photos", () => {
  const photo = async () => ({ bytes: await sharp({ create: { width: 30, height: 40, channels: 3, background: "#e8a" } }).png().toBuffer(), type: "image/png" });

  it("stores photos per variant card and keeps them when the card is removed", async () => {
    const category = await makeCategory();
    const product = await createProduct({ ...base, name: "Hộp gấu", categoryId: category.id, variants: [{ name: "3 gấu", price: 400000 }, { name: "5 gấu", price: 600000 }] });
    const [three, five] = await prisma.productVariant.findMany({ where: { productId: product.id }, orderBy: { sortOrder: "asc" } });
    const other = await createProduct({ ...base, name: "Khác", categoryId: category.id, variants: [{ name: "X", price: 1 }] });
    const otherVariant = await prisma.productVariant.findFirstOrThrow({ where: { productId: other.id } });

    const fivePhoto = await addProductImage(product.id, await photo(), five.id);
    const productPhoto = await addProductImage(product.id, await photo());
    const threePhoto = await addProductImage(product.id, await photo(), three.id);
    try {
      // The very first photo becomes the thumbnail, even when it belongs to a variant.
      expect([fivePhoto.isPrimary, productPhoto.isPrimary, threePhoto.isPrimary]).toEqual([true, false, false]);
      await expect(addProductImage(product.id, await photo(), otherVariant.id)).rejects.toThrow(/Biến thể này không còn/);

      // Removing the thumbnail hands it to a product photo before a variant photo.
      await removeProductImage(fivePhoto.id);
      expect((await prisma.productImage.findUniqueOrThrow({ where: { id: productPhoto.id } })).isPrimary).toBe(true);

      // Dropping the "3 gấu" card keeps its photo as a product photo.
      await updateProduct(product.id, { ...base, name: "Hộp gấu", categoryId: category.id, variants: [{ id: five.id, name: "5 gấu", price: 600000 }] });
      expect((await prisma.productImage.findUniqueOrThrow({ where: { id: threePhoto.id } })).productVariantId).toBeNull();
    } finally {
      await deleteProduct(product.id);
      await deleteProduct(other.id);
    }
  });
});

describe("cropping a photo", () => {
  it("replaces the stored file with the chosen part and keeps the photo's place", async () => {
    const category = await makeCategory();
    const product = await makeProduct(category.id);
    const bytes = await sharp({ create: { width: 900, height: 1200, channels: 3, background: "#8bd" } }).png().toBuffer();
    const image = await addProductImage(product.id, { bytes, type: "image/png" });
    try {
      await cropProductImage(image.id, { x: 0.25, y: 0.5, width: 0.5, height: 0.25 });

      const after = await prisma.productImage.findUniqueOrThrow({ where: { id: image.id } });
      expect(after.storagePath).not.toBe(image.storagePath);
      expect(after.isPrimary).toBe(true);
      await expect(readLocal(image.storagePath)).rejects.toThrow();
      const meta = await sharp(await readLocal(after.storagePath)).metadata();
      expect([meta.width, meta.height, meta.format]).toEqual([450, 300, "webp"]);

      await expect(cropProductImage(image.id, { x: 0.9, y: 0.9, width: 1.5, height: 0.1 })).rejects.toThrow(/không hợp lệ/);
      await expect(cropProductImage(image.id, { x: 0, y: 0, width: 0.01, height: 0.01 })).rejects.toThrow(/quá nhỏ/);
    } finally {
      await deleteProduct(product.id);
    }
  });
});

describe("shop settings", () => {
  it("accepts proper links and normalizes phones, rejects links to the wrong site", async () => {
    const s = await updateShopSettings({ shopName: "Bích Ngọc Florist", phone: "+84 912 345 678", zaloPhone: "0912345678", facebookUrl: "https://www.facebook.com/BichNgocFlorist", tiktokUrl: "https://www.tiktok.com/@bichngoc" });
    expect(s).toMatchObject({ phone: "0912345678", zaloPhone: "0912345678" });
    await expect(updateShopSettings({ shopName: "x", tiktokUrl: "https://evil.example.com/@x" })).rejects.toThrow();
    await expect(updateShopSettings({ shopName: "x", facebookUrl: "javascript:alert(1)" })).rejects.toThrow();
  });
});
