import { describe, expect, it } from "vitest";
import { catalogGallery } from "@/lib/catalog-gallery";

describe("catalogGallery", () => {
  it("puts product photos first, then each variant's photos with where they start", () => {
    const images = [
      { url: "p1", productVariantId: null },
      { url: "b1", productVariantId: "b" },
      { url: "p2", productVariantId: null },
      { url: "a1", productVariantId: "a" },
      { url: "b2", productVariantId: "b" },
    ];
    const variants = [{ id: "a" }, { id: "c" }, { id: "b" }];
    expect(catalogGallery(images, variants)).toEqual({
      images: ["p1", "p2", "a1", "b1", "b2"],
      variants: [
        { id: "a", imageIndex: 2 },
        { id: "c", imageIndex: null },
        { id: "b", imageIndex: 3 },
      ],
    });
  });

  it("ignores photos of a variant that is not listed", () => {
    expect(catalogGallery([{ url: "x", productVariantId: "gone" }], [])).toEqual({ images: [], variants: [] });
  });
});
