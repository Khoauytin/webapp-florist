"use client";

import { useEffect, useRef, useState } from "react";

/** The catalog shows photos in 3:4, so the frame keeps that shape. */
const ASPECT = 3 / 4;
const MAX_ZOOM = 4;

type Rect = { x: number; y: number; width: number; height: number };
type View = { zoom: number; x: number; y: number };

/**
 * Drag the photo inside a fixed 3:4 frame to choose what stays; zoom with two fingers, the mouse
 * wheel or the slider. Reports the kept part as fractions of the photo (the server does the crop).
 */
export function ImageCropper({ src, onChange }: { src: string; onChange: (rect: Rect) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const [frameW, setFrameW] = useState(0);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const [failed, setFailed] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);

  const frameH = frameW / ASPECT;
  // Zoom 1 = the photo just covers the frame.
  const cover = natural && frameW ? Math.max(frameW / natural.w, frameH / natural.h) : 0;

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setFrameW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** Keeps the photo covering the whole frame. */
  const clamp = (v: View): View => {
    if (!natural || !cover) return v;
    const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom));
    const w = natural.w * cover * zoom;
    const h = natural.h * cover * zoom;
    return { zoom, x: Math.min(0, Math.max(frameW - w, v.x)), y: Math.min(0, Math.max(frameH - h, v.y)) };
  };

  // Start with the photo centred in the frame.
  const [centred, setCentred] = useState(false);
  if (natural && cover && !centred) {
    setCentred(true);
    setView({ zoom: 1, x: (frameW - natural.w * cover) / 2, y: (frameH - natural.h * cover) / 2 });
  }

  useEffect(() => {
    if (!natural || !cover) return;
    const w = natural.w * cover * view.zoom;
    const h = natural.h * cover * view.zoom;
    onChange({ x: -view.x / w, y: -view.y / h, width: Math.min(1, frameW / w), height: Math.min(1, frameH / h) });
  }, [view, natural, cover, frameW, frameH, onChange]);

  /** Zoom while keeping the point (px, py) of the frame under the finger or cursor. */
  const zoomAt = (next: number, px: number, py: number) =>
    setView((v) => {
      const zoom = Math.min(MAX_ZOOM, Math.max(1, next));
      const k = zoom / v.zoom;
      return clamp({ zoom, x: px - (px - v.x) * k, y: py - (py - v.y) * k });
    });

  const local = (e: { clientX: number; clientY: number }) => {
    const r = frame.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.zoom };
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const now = local(e);
    pointers.current.set(e.pointerId, now);
    if (pointers.current.size === 1) {
      setView((v) => clamp({ ...v, x: v.x + now.x - prev.x, y: v.y + now.y - prev.y }));
    } else if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt((pinch.current.zoom * dist) / Math.max(1, pinch.current.dist), (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  // A non-passive wheel listener, so the page does not scroll while zooming the photo.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      setView((v) => {
        const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom * Math.exp(-e.deltaY / 400)));
        const k = zoom / v.zoom;
        return clamp({ zoom, x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k });
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  return (
    <div className="cropper">
      <div
        ref={frame}
        className="crop-frame"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        aria-label="Kéo ảnh để chọn phần giữ lại"
        role="img"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt=""
          draggable={false}
          onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          onError={() => setFailed(true)}
          style={
            natural && cover
              ? { width: natural.w * cover * view.zoom, height: natural.h * cover * view.zoom, transform: `translate(${view.x}px, ${view.y}px)` }
              : { opacity: 0 }
          }
        />
        <span className="crop-grid" aria-hidden="true" />
        {failed ? <p className="crop-failed">Không mở được ảnh.</p> : null}
      </div>
      <label className="crop-zoom">
        <span>Thu phóng</span>
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={view.zoom}
          disabled={!natural}
          onChange={(e) => zoomAt(Number(e.target.value), frameW / 2, frameH / 2)}
        />
      </label>
      <p className="muted small">Kéo ảnh để chọn phần giữ lại. Chụm hai ngón tay hoặc kéo thanh trên để phóng to.</p>
    </div>
  );
}
