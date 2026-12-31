"use client";

import { useEffect, useRef, useState } from "react";

type Rect = { x: number; y: number; width: number; height: number };
/** The crop box in the photo's own pixels; its height is always width / aspect. */
type Box = { x: number; y: number; w: number };
type Corner = "nw" | "ne" | "sw" | "se";
type Drag =
  | { kind: "move"; start: { x: number; y: number }; box: Box }
  | { kind: "resize"; corner: Corner; anchor: { x: number; y: number } }
  | { kind: "pinch"; dist: number; box: Box };

const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

/**
 * Shows the whole photo with a crop box of a fixed shape (`aspect` = width / height) on top. The box
 * never leaves the photo; outside it the photo is dimmed. Drag the box to move it; drag a corner,
 * pinch, scroll or use the slider to resize it. Reports the kept part as fractions of the photo.
 */
export function ImageCropper({ src, aspect, onChange }: { src: string; aspect: number; onChange: (rect: Rect) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [failed, setFailed] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<Drag | null>(null);

  // The space the photo may take: the dialog's width, and about half the screen's height.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setRoom({ w: Math.min(el.clientWidth, 360), h: Math.min(window.innerHeight * 0.55, 480) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Display scale: the whole photo fits in the room.
  const scale = natural && room.w ? Math.min(room.w / natural.w, room.h / natural.h) : 0;
  const maxW = natural ? Math.min(natural.w, natural.h * aspect) : 0;
  const minW = Math.min(maxW, Math.max(maxW * 0.15, 40));

  const clamp = (b: Box): Box => {
    if (!natural) return b;
    const w = Math.min(maxW, Math.max(minW, b.w));
    const h = w / aspect;
    return { w, x: Math.min(natural.w - w, Math.max(0, b.x)), y: Math.min(natural.h - h, Math.max(0, b.y)) };
  };

  // Start with the biggest box that fits, in the middle of the photo.
  if (natural && !box) {
    setBox({ w: maxW, x: (natural.w - maxW) / 2, y: (natural.h - maxW / aspect) / 2 });
  }

  useEffect(() => {
    if (!natural || !box) return;
    onChange({ x: box.x / natural.w, y: box.y / natural.h, width: box.w / natural.w, height: box.w / aspect / natural.h });
  }, [box, natural, aspect, onChange]);

  /** Resize around the box's centre. */
  const resizeTo = (from: Box, w: number) => {
    const cx = from.x + from.w / 2;
    const cy = from.y + from.w / aspect / 2;
    const next = Math.min(maxW, Math.max(minW, w));
    return clamp({ w: next, x: cx - next / 2, y: cy - next / aspect / 2 });
  };

  /** Pointer position in the photo's own pixels. */
  const local = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!natural || !box || !scale) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      drag.current = { kind: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y), box };
      return;
    }
    const corner = (e.target as HTMLElement).dataset.corner as Corner | undefined;
    if (corner) {
      const h = box.w / aspect;
      // The opposite corner stays where it is.
      drag.current = {
        kind: "resize",
        corner,
        anchor: { x: corner.includes("w") ? box.x + box.w : box.x, y: corner.includes("n") ? box.y + h : box.y },
      };
    } else {
      drag.current = { kind: "move", start: p, box };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!natural || !pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const d = drag.current;
    if (!d) return;
    if (d.kind === "move") {
      setBox(clamp({ ...d.box, x: d.box.x + p.x - d.start.x, y: d.box.y + p.y - d.start.y }));
    } else if (d.kind === "pinch" && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      setBox(resizeTo(d.box, (d.box.w * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(1, d.dist)));
    } else if (d.kind === "resize") {
      const west = d.corner.includes("w");
      const north = d.corner.includes("n");
      // Space between the fixed corner and the photo's edges, in the dragged direction.
      const space = Math.min(west ? d.anchor.x : natural.w - d.anchor.x, (north ? d.anchor.y : natural.h - d.anchor.y) * aspect);
      const want = Math.max(Math.abs(p.x - d.anchor.x), Math.abs(p.y - d.anchor.y) * aspect);
      const w = Math.min(space, maxW, Math.max(minW, want));
      const h = w / aspect;
      setBox(clamp({ w, x: west ? d.anchor.x - w : d.anchor.x, y: north ? d.anchor.y - h : d.anchor.y }));
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    // After a pinch, a remaining finger starts a fresh move.
    const rest = [...pointers.current.values()][0];
    drag.current = rest && box ? { kind: "move", start: rest, box } : null;
  };

  // A non-passive wheel listener, so the page does not scroll while resizing the box.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setBox((b) => (b ? resizeTo(b, b.w * Math.exp(-e.deltaY / 400)) : b));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  const ready = natural && box && scale ? { natural, box, scale } : null;
  const shown = ready
    ? { left: ready.box.x * ready.scale, top: ready.box.y * ready.scale, width: ready.box.w * ready.scale, height: (ready.box.w / aspect) * ready.scale }
    : null;

  return (
    <div className="cropper" ref={wrap}>
      <div
        ref={stage}
        className="crop-stage"
        style={ready ? { width: ready.natural.w * ready.scale, height: ready.natural.h * ready.scale } : { width: "100%", maxWidth: 300, aspectRatio: aspect }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        aria-label="Kéo khung để chọn phần giữ lại"
        role="img"
      >
        <div className="crop-clip">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt=""
            draggable={false}
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => setFailed(true)}
            style={ready ? undefined : { opacity: 0 }}
          />
          {shown ? <span className="crop-box" style={shown} aria-hidden="true" /> : null}
        </div>
        {shown
          ? CORNERS.map((c) => (
              <span
                key={c}
                className="crop-handle"
                data-corner={c}
                aria-hidden="true"
                style={{ left: shown.left + (c.includes("e") ? shown.width : 0), top: shown.top + (c.includes("s") ? shown.height : 0) }}
              />
            ))
          : null}
        {failed ? <p className="crop-failed">Không mở được ảnh.</p> : null}
      </div>
      <label className="crop-zoom">
        <span>Cỡ khung</span>
        <input
          type="range"
          min={minW}
          max={maxW}
          step={1}
          value={box?.w ?? 0}
          disabled={!ready || maxW <= minW}
          onChange={(e) => setBox((b) => (b ? resizeTo(b, Number(e.target.value)) : b))}
        />
      </label>
      <p className="muted small">Kéo khung sáng để chọn phần giữ lại. Kéo góc khung, chụm hai ngón tay hoặc kéo thanh trên để đổi cỡ.</p>
    </div>
  );
}
