import { useCallback, useEffect, useRef, type RefObject } from 'react';

/**
 * A scrollbar that only shows while the user is scrolling.
 *
 * The thumb is painted transparent until a scroll happens; the element then
 * carries `data-scrolling="true"` for a moment, and the CSS reveals the
 * thumb. It fades out again when the scrolling stops.
 *
 * The gutter keeps its width the whole time, so nothing shifts when the
 * thumb appears.
 *
 * Pass `ref` when the caller already owns a ref to the scroller (the chat
 * does, for its stick-to-bottom logic); otherwise use the returned one.
 */
export function useAutoHideScrollbar<T extends HTMLElement = HTMLElement>(options?: {
  ref?: RefObject<T | null>;
  idleMs?: number;
}) {
  const ownRef = useRef<T | null>(null);
  const ref = options?.ref ?? ownRef;
  const idleMs = options?.idleMs ?? 700;
  const timer = useRef<number | null>(null);

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.dataset.scrolling = 'true';
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (ref.current) ref.current.dataset.scrolling = 'false';
      timer.current = null;
    }, idleMs);
  }, [ref, idleMs]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  return { ref, onScroll };
}