"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, useTransition } from "react";
import { Icon } from "@/components/admin/icon";
import { ImageCropper } from "@/components/admin/image-cropper";
import { uploadPhotos } from "@/components/admin/image-upload";
import { Dialog, ErrorAlert, Field, MoneyInput, Switch, toast } from "@/components/admin/ui";
import {
  archiveProductAction,
  cropImageAction,
  deleteProductAction,
  previewCodeAction,
  removeImageAction,
  saveProductAction,
  setPrimaryImageAction,
  uploadImageAction,
} from "@/server/actions/catalog.actions";

export interface ProductFormValues {
  name: string;
  categoryId: string;
  price: number | null;
  size: string;
  color: string;
  description: string;
  isVisible: boolean;
  variants: { id?: string; key: string; name: string; price: number | null }[];
}

let variantKeySeq = 0;
const newVariantKey = () => `variant-${++variantKeySeq}`;

export function ProductForm({
  productId,
  code,
  initial,
  categories,
  initialPreview,
  variantImages = {},
}: {
  productId: string | null;
  code?: string;
  initial: ProductFormValues;
  categories: { id: string; name: string; codePrefix: string }[];
  initialPreview: string | null;
  /** saved photos of each variant card, by variant id */
  variantImages?: Record<string, ManagedImage[]>;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [preview, setPreview] = useState(initialPreview);
  const [error, setError] = useState<string | null>(null);
  const [fe, setFe] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const [archiving, setArchiving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const set = <K extends keyof ProductFormValues>(k: K, val: ProductFormValues[K]) => setV((s) => ({ ...s, [k]: val }));

  const changeCategory = (id: string) => {
    set("categoryId", id);
    if (!productId && id) start(async () => setPreview(await previewCodeAction(id)));
  };
  const save = () =>
    start(async () => {
      setError(null);
      setFe({});
      const r = await saveProductAction(productId, {
        ...v,
        size: v.size || undefined,
        color: v.color || undefined,
        description: v.description || undefined,
        variants: v.variants.map(({ id, name, price }) => ({ id, name, price })),
      });
      if (!r.ok) {
        setError(r.error ?? "Có lỗi xảy ra");
        setFe(r.fieldErrors ?? {});
        return;
      }
      toast(productId ? (r.message ?? "Đã lưu") : `Đã tạo ${r.code}. Thêm ảnh cho mẫu ngay bên dưới.`);
      if (!productId) router.push(`/admin/products/${r.id}`);
      router.refresh();
    });
  const archive = () =>
    start(async () => {
      const r = await archiveProductAction(productId!);
      if (!r.ok) return setError(r.error ?? "Có lỗi xảy ra");
      toast(r.message ?? "Đã lưu trữ");
      router.push("/admin/products");
      router.refresh();
    });
  const remove = () =>
    start(async () => {
      setDeleteError(null);
      const r = await deleteProductAction(productId!);
      if (!r.ok) return setDeleteError(r.error ?? "Không thể xóa sản phẩm");
      toast(r.message ?? "Đã xóa sản phẩm");
      router.push("/admin/products");
      router.refresh();
    });
  const addVariant = () =>
    setV((current) => ({
      ...current,
      variants: [...current.variants, { key: newVariantKey(), name: "", price: current.variants.length ? null : current.price }],
    }));
  const updateVariant = (key: string, patch: Partial<ProductFormValues["variants"][number]>) =>
    setV((current) => ({ ...current, variants: current.variants.map((variant) => (variant.key === key ? { ...variant, ...patch } : variant)) }));
  const removeVariant = (key: string) => setV((current) => ({ ...current, variants: current.variants.filter((variant) => variant.key !== key) }));
  const moveVariant = (index: number, direction: -1 | 1) =>
    setV((current) => {
      const swap = index + direction;
      if (swap < 0 || swap >= current.variants.length) return current;
      const variants = [...current.variants];
      [variants[index], variants[swap]] = [variants[swap], variants[index]];
      return { ...current, variants };
    });

  return (
    <form
      className="card pad stack"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      noValidate
    >
      <div className="autocode">
        <Icon name="tag" className="icon-sm" />
        {productId ? (
          <span>
            Mã sản phẩm <b>{code}</b> (không đổi)
          </span>
        ) : preview ? (
          <span>
            Mã sẽ tự sinh khi lưu: <b>{preview}</b>
          </span>
        ) : (
          <span>Chọn danh mục để xem mã sẽ được tạo.</span>
        )}
      </div>
      <ErrorAlert message={error} />
      <Field label="Tên mẫu" htmlFor="pn" error={fe.name} required>
        <input className="input" id="pn" value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={200} placeholder="Ví dụ: Bó hồng pastel" aria-invalid={fe.name ? true : undefined} />
      </Field>
      <Field label="Danh mục" htmlFor="pc" error={fe.categoryId} required>
        <select className="input fselect" id="pc" value={v.categoryId} onChange={(e) => changeCategory(e.target.value)} aria-invalid={fe.categoryId ? true : undefined}>
          <option value="">Chọn danh mục</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.codePrefix})
            </option>
          ))}
        </select>
      </Field>
      {v.variants.length ? null : (
        <Field label="Giá (đ)" htmlFor="pp" error={fe.price} hint="Để trống thì trang khách hiện “Liên hệ báo giá”. Mẫu chưa có giá chưa thêm vào đơn được.">
          <MoneyInput id="pp" value={v.price} onChange={(n) => set("price", n)} placeholder="Liên hệ báo giá" describedBy="pp-hint" />
        </Field>
      )}
      <section className="variant-editor" aria-labelledby="variant-title">
        <div className="variant-editor-head">
          <h2 id="variant-title">Biến thể</h2>
          {!v.variants.length ? (
            <button className="btn btn-light btn-sm" type="button" onClick={addVariant}>
              <Icon name="plus" className="icon-sm" />
              Thêm lựa chọn
            </button>
          ) : null}
        </div>
        {fe.variants ? <p className="err">{fe.variants}</p> : null}
        {v.variants.length ? (
          <div className="variant-list">
            {v.variants.map((variant, index) => (
              <article className="variant-card" key={variant.key}>
                <div className="variant-card-head">
                  <div>
                    <b>Biến thể {index + 1}</b>
                    {index === 0 ? <span className="variant-default">Mặc định</span> : null}
                  </div>
                  <div className="variant-card-actions">
                    <button className="btn btn-ghost btn-sm" type="button" onClick={() => moveVariant(index, -1)} disabled={index === 0} aria-label={`Đưa biến thể ${index + 1} lên`}>
                      <Icon name="up" className="icon-sm" />
                    </button>
                    <button className="btn btn-ghost btn-sm" type="button" onClick={() => moveVariant(index, 1)} disabled={index === v.variants.length - 1} aria-label={`Đưa biến thể ${index + 1} xuống`}>
                      <Icon name="down" className="icon-sm" />
                    </button>
                    <button className="btn btn-ghost btn-sm variant-remove" type="button" onClick={() => removeVariant(variant.key)} aria-label={`Xóa biến thể ${index + 1}`}>
                      <Icon name="trash" className="icon-sm" />
                    </button>
                  </div>
                </div>
                <div className="row2">
                  <Field label="Tên biến thể" htmlFor={`variant-name-${variant.key}`} required>
                    <input
                      className="input"
                      id={`variant-name-${variant.key}`}
                      value={variant.name}
                      onChange={(event) => updateVariant(variant.key, { name: event.target.value })}
                      maxLength={120}
                      placeholder="Ví dụ: Size S hoặc 3 gấu"
                    />
                  </Field>
                  <Field label="Giá (đ)" htmlFor={`variant-price-${variant.key}`} required>
                    <MoneyInput id={`variant-price-${variant.key}`} value={variant.price} onChange={(price) => updateVariant(variant.key, { price })} placeholder="Nhập giá" />
                  </Field>
                </div>
                <p className="variant-photos-label">Ảnh của biến thể</p>
                {productId && variant.id ? (
                  <ImageManager productId={productId} variantId={variant.id} images={variantImages[variant.id] ?? []} />
                ) : (
                  <p className="muted small">{productId ? "Bấm Lưu sản phẩm rồi thêm ảnh cho biến thể này." : "Tạo sản phẩm xong thì thêm được ảnh cho biến thể."}</p>
                )}
              </article>
            ))}
            <button className="btn btn-light btn-block" type="button" onClick={addVariant} disabled={v.variants.length >= 20}>
              <Icon name="plus" />
              {v.variants.length >= 20 ? "Đã đủ 20 lựa chọn" : "Thêm lựa chọn"}
            </button>
          </div>
        ) : null}
      </section>
      <div className="row2">
        <Field label="Kích thước" htmlFor="psz">
          <input className="input" id="psz" value={v.size} onChange={(e) => set("size", e.target.value)} maxLength={120} placeholder="40 x 55 cm" />
        </Field>
        <Field label="Màu sắc" htmlFor="pcl">
          <input className="input" id="pcl" value={v.color} onChange={(e) => set("color", e.target.value)} maxLength={120} placeholder="Hồng, trắng" />
        </Field>
      </div>
      <Field label="Mô tả" htmlFor="pd">
        <textarea className="textarea" id="pd" value={v.description} onChange={(e) => set("description", e.target.value)} maxLength={2000} />
      </Field>
      <label className="check-row">
        Hiện trên web
        <Switch checked={v.isVisible} onChange={(b) => set("isVisible", b)} label="Hiện trên web" />
      </label>
      <button className="btn btn-ink btn-block" type="submit" disabled={pending}>
        {pending ? "Đang lưu..." : productId ? "Lưu sản phẩm" : "Tạo sản phẩm"}
      </button>
      {productId ? (
        <button className="btn btn-light btn-block" type="button" onClick={() => setArchiving(true)} disabled={pending}>
          Lưu trữ mẫu này
        </button>
      ) : null}
      {productId ? (
        <button
          className="btn btn-danger btn-block"
          type="button"
          disabled={pending}
          onClick={() => {
            setDeleteError(null);
            setDeleting(true);
          }}
        >
          <Icon name="trash" />
          Xóa vĩnh viễn
        </button>
      ) : null}
      <Dialog open={archiving} onClose={() => setArchiving(false)} label="Lưu trữ mẫu">
        <h2>Lưu trữ mẫu {code}?</h2>
        <p className="muted">Mẫu sẽ biến khỏi trang khách và danh sách chọn khi tạo đơn. Các đơn cũ vẫn giữ nguyên tên và giá đã đặt.</p>
        <div className="actions">
          <button className="btn btn-light" type="button" onClick={() => setArchiving(false)}>
            Không
          </button>
          <button className="btn btn-danger" type="button" onClick={archive} disabled={pending}>
            Lưu trữ
          </button>
        </div>
      </Dialog>
      <Dialog open={deleting} onClose={() => setDeleting(false)} label="Xóa sản phẩm">
        <h2>Xóa vĩnh viễn mẫu {code}?</h2>
        <ErrorAlert message={deleteError} />
        <p className="muted">Sản phẩm và toàn bộ ảnh sẽ bị xóa, không thể khôi phục. Các đơn đã đặt mẫu này vẫn giữ nguyên mã, tên và giá lúc đặt. Nếu chỉ muốn tạm cất đi, hãy chọn Lưu trữ.</p>
        <div className="actions">
          <button className="btn btn-light" type="button" onClick={() => setDeleting(false)} disabled={pending}>
            Không
          </button>
          <button className="btn btn-danger" type="button" onClick={remove} disabled={pending}>
            {pending ? "Đang xóa..." : "Xóa vĩnh viễn"}
          </button>
        </div>
      </Dialog>
      <Link className="btn btn-light btn-block" href="/admin/products">
        Quay lại danh sách
      </Link>
    </form>
  );
}

type ManagedImage = { id: string; url: string; isPrimary: boolean };

/** Photo grid with upload, for the product itself or (with `variantId`) for one variant card. */
export function ImageManager({ productId, images, variantId }: { productId: string; images: ManagedImage[]; variantId?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const inputId = `img-upload-${variantId ?? "product"}`;
  const [cropping, setCropping] = useState<ManagedImage | null>(null);
  // The crop box takes the shape of the thumbnail the owner tapped, so the result looks like it.
  const [cropAspect, setCropAspect] = useState(0.6);
  const [cropError, setCropError] = useState<string | null>(null);
  const cropRect = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const onCropChange = useCallback((rect: { x: number; y: number; width: number; height: number }) => {
    cropRect.current = rect;
  }, []);
  const saveCrop = () => {
    const image = cropping;
    const rect = cropRect.current;
    if (!image || !rect) return;
    start(async () => {
      setCropError(null);
      let r: { ok: boolean; message?: string; error?: string };
      try {
        r = await cropImageAction(productId, image.id, rect);
      } catch {
        r = { ok: false, error: "Không lưu được. Kiểm tra mạng rồi thử lại." };
      }
      if (!r.ok) return setCropError(r.error ?? "Không cắt được ảnh");
      setCropping(null);
      toast(r.message ?? "Đã cắt ảnh");
      router.refresh();
    });
  };

  const upload = (files: FileList | null) => {
    if (!files?.length) return;
    setMsg(null);
    const picked = Array.from(files);
    start(async () => {
      const { uploaded, error } = await uploadPhotos(picked, (form) => uploadImageAction(productId, form, variantId ?? null));
      if (input.current) input.current.value = "";
      if (error) setMsg(uploaded ? `Đã thêm ${uploaded} ảnh. ${error}` : error);
      else toast(uploaded > 1 ? `Đã thêm ${uploaded} ảnh` : "Đã thêm ảnh");
      if (uploaded) router.refresh();
    });
  };
  const act = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) =>
    start(async () => {
      const r = await fn();
      toast(r.ok ? (r.message ?? "Đã lưu") : (r.error ?? "Có lỗi xảy ra"));
      router.refresh();
    });

  const grid = images.length ? (
    <div className={variantId ? "imggrid imggrid-sm" : "imggrid"}>
      {images.map((img) => (
        <figure key={img.id} className={!variantId && img.isPrimary ? "primary" : undefined}>
          <button
            className="img-crop-btn"
            type="button"
            disabled={pending}
            onClick={(e) => {
              const shown = e.currentTarget.querySelector("img")?.getBoundingClientRect();
              if (shown?.width && shown.height) setCropAspect(shown.width / shown.height);
              cropRect.current = null;
              setCropError(null);
              setCropping(img);
            }}
            aria-label="Cắt ảnh này"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={img.url} alt={variantId ? "Ảnh biến thể" : img.isPrimary ? "Ảnh chính" : "Ảnh mẫu"} width={120} height={160} loading="lazy" />
            <span className="img-crop-hint" aria-hidden="true">
              Cắt
            </span>
          </button>
          <figcaption>
            {variantId ? null : img.isPrimary ? (
              <span className="pill st-NEW">Ảnh chính</span>
            ) : (
              <button className="btn btn-ghost btn-sm" type="button" disabled={pending} onClick={() => act(() => setPrimaryImageAction(productId, img.id))}>
                Đặt chính
              </button>
            )}
            <button className="btn btn-ghost btn-sm" type="button" disabled={pending} onClick={() => act(() => removeImageAction(productId, img.id))} aria-label="Xóa ảnh này">
              Xóa
            </button>
          </figcaption>
        </figure>
      ))}
    </div>
  ) : variantId ? null : (
    <p className="muted small">Chưa có ảnh. Ảnh đầu tiên sẽ là ảnh chính trên trang khách.</p>
  );
  const cropDialog = (
    <Dialog open={!!cropping} onClose={() => setCropping(null)} label="Cắt ảnh">
      <h2>Cắt ảnh</h2>
      <ErrorAlert message={cropError} />
      {cropping ? <ImageCropper src={cropping.url} aspect={cropAspect} onChange={onCropChange} /> : null}
      <div className="actions">
        <button className="btn btn-light" type="button" onClick={() => setCropping(null)} disabled={pending}>
          Hủy
        </button>
        <button className="btn btn-ink" type="button" onClick={saveCrop} disabled={pending}>
          {pending ? "Đang lưu..." : "Lưu ảnh đã cắt"}
        </button>
      </div>
    </Dialog>
  );
  const picker = (
    <div>
      <input ref={input} id={inputId} type="file" accept="image/*" multiple className="sr" onChange={(e) => upload(e.target.files)} disabled={pending} />
      <label htmlFor={inputId} className={variantId ? "btn btn-light btn-sm" : "btn btn-light"} aria-disabled={pending}>
        {pending ? <span className="spinner" aria-hidden="true" /> : <Icon name="image" className={variantId ? "icon-sm" : undefined} />}
        {pending ? "Đang tải ảnh..." : variantId ? "Thêm ảnh biến thể" : "Thêm ảnh"}
      </label>
    </div>
  );

  if (variantId) {
    return (
      <div className="variant-photos">
        {grid}
        <ErrorAlert message={msg} />
        {picker}
        {cropDialog}
      </div>
    );
  }
  return (
    <section className="card pad stack" aria-labelledby="h-img">
      <h2 id="h-img">Ảnh</h2>
      {grid}
      <ErrorAlert message={msg} />
      {picker}
      {cropDialog}
    </section>
  );
}
