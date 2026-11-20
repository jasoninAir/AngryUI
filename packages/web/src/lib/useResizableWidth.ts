import { useCallback, useEffect, useRef, useState } from 'react';

export interface ResizableWidthOptions {
  /** localStorage key used to remember the width. */
  storageKey: string;
  initial: number;
  min: number;
  max: number;
  /** 1 when dragging to the right widens the panel, -1 when it narrows it. */
  direction?: 1 | -1;
}

export interface ResizableWidth {
  width: number;
  dragging: boolean;
  handleProps: {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => void;
  };
}

/** Drag-to-resize width with a persisted value, used by the docked drawers. */
export function useResizableWidth({
  storageKey,
  initial,
  min,
  max,
  direction = 1,
}: ResizableWidthOptions): ResizableWidth {
  const [width, setWidth] = useState(() => {
    if (typeof window === 'undefined') return initial;
    const raw = Number(window.localStorage.getItem(storageKey));
    return Number.isFinite(raw) && raw >= min && raw <= max ? raw : initial;
  });
  const [dragging, setDragging] = useState(false);
  const widthRef = useRef(width);
  const startRef = useRef<{ x: number; width: number } | null>(null);

  const applyWidth = useCallback(
    (next: number) => {
      const clamped = Math.min(max, Math.max(min, next));
      widthRef.current = clamped;
      setWidth(clamped);
    },
    [max, min],
  );

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      event.preventDefault();
      startRef.current = { x: event.clientX, width: widthRef.current };
      setDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const start = startRef.current;
      if (!start) return;
      applyWidth(start.width + (event.clientX - start.x) * direction);
    },
    [applyWidth, direction],
  );

  const onPointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (!startRef.current) return;
      startRef.current = null;
      setDragging(false);
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Pointer already released
      }
      try {
        window.localStorage.setItem(storageKey, String(Math.round(widthRef.current)));
      } catch {
        // Ignore storage error
      }
    },
    [storageKey],
  );

  // Keep text selection out of the way while dragging.
  useEffect(() => {
    if (!dragging || typeof document === 'undefined') return;
    const previous = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.userSelect = previous;
    };
  }, [dragging]);

  return { width, dragging, handleProps: { onPointerDown, onPointerMove, onPointerUp } };
}
