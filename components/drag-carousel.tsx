"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export function DragCarousel({ children, className, label, resetKey, snapOne }: { snapOne?: boolean; children: React.ReactNode; className?: string; label: string; resetKey?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; time: number; index: number } | null>(null);
  const drag = useRef({ active: false, moved: false, captured: false, startX: 0, startScroll: 0 });

  useEffect(() => {
    ref.current?.scrollTo({ left: 0, behavior: "auto" });
  }, [resetKey]);

  function finishDrag(cancelled: boolean) {
    const element = ref.current;
    const { active, moved, startScroll } = drag.current;
    drag.current.active = false;
    drag.current.captured = false;
    if (!element || !snapOne || !active || !moved) return;
    const step = element.scrollWidth - element.clientWidth;
    const stride = step / (element.childElementCount - 1);
    if (!Number.isFinite(stride) || stride <= 0) { element.style.scrollSnapType = ""; return; }
    const delta = element.scrollLeft - startScroll;
    const direction = !cancelled && Math.abs(delta) > stride * .15 ? Math.sign(delta) : 0;
    element.scrollTo({
      left: (Math.round(startScroll / stride) + direction) * stride,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
    window.setTimeout(() => {
      if (!drag.current.active) element.style.scrollSnapType = "";
    }, 500);
  }

  return <div
    ref={ref}
    data-snap-one={snapOne || undefined}
    className={cn("drag-carousel", className)}
    aria-label={label}
    onTouchStart={(event) => {
      const el = event.currentTarget;
      const point = event.touches[0];
      const stride = (el.scrollWidth - el.clientWidth) / (el.childElementCount - 1);
      touch.current = snapOne && event.touches.length === 1 && stride > 0 && Number.isFinite(stride)
        ? { x: point.clientX, y: point.clientY, time: event.timeStamp, index: Math.round(el.scrollLeft / stride) }
        : null;
    }}
    onTouchCancel={() => { touch.current = null; }}
    onTouchEnd={(event) => {
      const start = touch.current;
      touch.current = null;
      if (!start || event.touches.length) return;
      const point = event.changedTouches[0];
      const dx = start.x - point.clientX;
      if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(start.y - point.clientY)) return;
      const el = event.currentTarget;
      const stride = (el.scrollWidth - el.clientWidth) / (el.childElementCount - 1);
      const fast = Math.abs(dx) / Math.max(1, event.timeStamp - start.time) > .3;
      const direction = Math.abs(dx) >= (fast ? 18 : stride * .15) ? Math.sign(dx) : 0;
      requestAnimationFrame(() => {
        if (!touch.current) el.scrollTo({
          left: (start.index + direction) * stride,
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        });
      });
    }}
    onPointerDown={(event) => {
      if (snapOne) drag.current.moved = false;
      if (event.pointerType !== "mouse" || !event.isPrimary || event.button !== 0) return;
      // Links and buttons are valid drag handles: a real drag is suppressed in
      // onClickCapture, while a stationary pointer still activates the card.
      if ((event.target as HTMLElement).closest("input, select, textarea")) return;
      const element = ref.current;
      if (!element) return;
      drag.current = { active: true, moved: false, captured: false, startX: event.clientX, startScroll: element.scrollLeft };
    }}
    onPointerMove={(event) => {
      const element = ref.current;
      if (!element || !drag.current.active) return;
      const distance = event.clientX - drag.current.startX;
      if (Math.abs(distance) <= 7 && !drag.current.moved) return;
      if (!drag.current.captured) {
        if (snapOne) element.style.scrollSnapType = "none";
        element.setPointerCapture(event.pointerId);
        drag.current.captured = true;
      }
      drag.current.moved = true;
      let shift = distance;
      if (snapOne && element.childElementCount > 1) {
        const stride = (element.scrollWidth - element.clientWidth) / (element.childElementCount - 1);
        shift = Math.max(-stride, Math.min(stride, distance));
      }
      element.scrollLeft = drag.current.startScroll - shift;
    }}
    onPointerUp={() => finishDrag(false)}
    onPointerCancel={() => finishDrag(true)}
    onLostPointerCapture={(event) => { if (event.target === event.currentTarget) finishDrag(true); }}
    onClickCapture={(event) => {
      if (drag.current.moved) { event.preventDefault(); event.stopPropagation(); drag.current.moved = false; }
    }}
    onWheel={(event) => {
      if (snapOne) return;
      const element = ref.current;
      if (!element || element.scrollWidth <= element.clientWidth) return;
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        element.scrollBy({ left: event.deltaY, behavior: "smooth" });
      }
    }}
  >{children}</div>;
}
