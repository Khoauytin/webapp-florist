"use client";

/**
 * Photo upload from the admin, built for phones. iPhone photos are 12 to 48 megapixels and often
 * several MB, while a server action accepts at most 4 MB (and Vercel 4.5 MB). So every photo is
 * shrunk in the browser first, and one that still cannot be made small enough is refused here with
 * a clear message instead of failing on the server.
 */

/** Long edge after shrinking; the server stores at most 1200px anyway. */
const MAX_EDGE = 1600;
/** Stay well under the 4 MB server action limit (the form data adds a little). */
export const MAX_UPLOAD_BYTES = 3.5 * 1024 * 1024;

/**
 * Decode with an <img> element: it applies the EXIF rotation everywhere and is what iPhone Safari
 * decodes most reliably (HEIC included). createImageBitmap is only the fallback.
 */
async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; done: () => void }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("empty image");
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    const bitmap = await createImageBitmap(file);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, done: () => bitmap.close() };
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/** A JPEG of at most MAX_EDGE px, or null when the browser cannot read the photo. */
export async function shrinkImage(file: File): Promise<Blob | null> {
  let decoded;
  try {
    decoded = await decode(file);
  } catch {
    return null;
  }
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(decoded.width, decoded.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(decoded.width * scale));
    canvas.height = Math.max(1, Math.round(decoded.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.88, 0.75, 0.6]) {
      const blob = await toJpeg(canvas, quality);
      if (blob && blob.size <= MAX_UPLOAD_BYTES) return blob;
    }
    return null;
  } finally {
    decoded.done();
    // Free the canvas memory right away: iPhone Safari has a small total canvas budget.
  }
}

type UploadResult = { ok: boolean; error?: string };

/**
 * Shrinks and uploads the photos one by one through `send`. Stops at the first failure and returns
 * how many were uploaded plus a message to show.
 */
export async function uploadPhotos(files: File[], send: (form: FormData) => Promise<UploadResult>): Promise<{ uploaded: number; error: string | null }> {
  let uploaded = 0;
  for (const file of files) {
    const small = await shrinkImage(file);
    let body: Blob;
    if (small) {
      body = small;
    } else if (file.size <= MAX_UPLOAD_BYTES && file.type.startsWith("image/")) {
      // The browser could not read it but it is small: let the server try (it converts with sharp).
      body = file;
    } else {
      return { uploaded, error: `Không đọc được ảnh "${file.name}". Hãy chọn ảnh JPG hoặc PNG, hoặc chụp màn hình ảnh đó rồi tải lên.` };
    }
    const form = new FormData();
    const name = small ? file.name.replace(/\.\w+$/, "") + ".jpg" : file.name;
    form.set("file", new File([body], name, { type: body.type || file.type || "image/jpeg" }));
    let result: UploadResult;
    try {
      result = await send(form);
    } catch {
      // Network drop, request too large, or the server action crashed.
      return { uploaded, error: "Không tải được ảnh lên. Kiểm tra mạng rồi thử lại." };
    }
    if (!result.ok) return { uploaded, error: result.error ?? "Không tải được ảnh." };
    uploaded++;
  }
  return { uploaded, error: null };
}
