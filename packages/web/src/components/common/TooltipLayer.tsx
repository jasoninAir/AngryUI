import { useEffect, useState } from 'react';

interface TipState {
  text: string;
  /** Anchor point (top centre of the control). */
  x: number;
  y: number;
}

/**
 * One tooltip for the whole app.
 *
 * `title` attributes are mouse-only: the hint disappears when the pointer
 * leaves and a keyboard user never sees it. Controls opt in with
 * `data-tip="…"`, and the hint shows on hover *and* on keyboard focus.
 *
 * The element keeps its `aria-label`, so this is a supplement and never the
 * accessible name.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<TipState | null>(null);

  useEffect(() => {
    const show = (target: Element | null) => {
      if (!target) {
        setTip(null);
        return;
      }
      const text = target.getAttribute('data-tip');
      if (!text) {
        setTip(null);
        return;
      }
      const rect = target.getBoundingClientRect();
      setTip({ text, x: rect.left + rect.width / 2, y: rect.top });
    };

    const onPointerOver = (event: PointerEvent) => {
      // Touch pointers would leave the hint stuck on screen after a tap.
      if (event.pointerType !== 'mouse') return;
      show(event.target instanceof Element ? event.target.closest('[data-tip]') : null);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const next = event.relatedTarget;
      if (next instanceof Element && next.closest('[data-tip]')) return;
      setTip(null);
    };

    // Touch has no hover, so a long press stands in for it: hold for half a
    // second and the hint appears, then fades on its own.
    let pressTimer: number | null = null;
    let pressOrigin: { x: number; y: number } | null = null;
    let pressTipShown = false;

    const cancelPress = () => {
      if (pressTimer !== null) {
        window.clearTimeout(pressTimer);
        pressTimer = null;
      }
      pressOrigin = null;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      const target = event.target instanceof Element ? event.target.closest('[data-tip]') : null;
      if (!target) return;
      pressTipShown = false;
      pressOrigin = { x: event.clientX, y: event.clientY };
      cancelPress();
      pressOrigin = { x: event.clientX, y: event.clientY };
      pressTimer = window.setTimeout(() => {
        pressTimer = null;
        pressTipShown = true;
        show(target);
      }, 500);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!pressOrigin || event.pointerType !== 'touch') return;
      const moved =
        Math.abs(event.clientX - pressOrigin.x) > 10 ||
        Math.abs(event.clientY - pressOrigin.y) > 10;
      if (moved) cancelPress();
    };

    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      cancelPress();
      if (!pressTipShown) return;
      pressTipShown = false;
      window.setTimeout(() => setTip(null), 2000);
    };

    const onContextMenu = (event: MouseEvent) => {
      if (!pressTipShown) return;
      event.preventDefault();
    };

    const onFocusIn = (event: FocusEvent) => {
      show(event.target instanceof Element ? event.target.closest('[data-tip]') : null);
    };
    const onFocusOut = () => setTip(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTip(null);
    };
    const onScroll = () => setTip(null);

    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', cancelPress);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', cancelPress);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  if (!tip) return null;

  // Keep the hint inside the window: flip it below the control when there is
  // no room above.
  const flip = tip.y < 64;
  return (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-[100] max-w-[16rem] rounded-code bg-inverse-surface px-2.5 py-1 text-label-medium text-inverse-on-surface shadow-level-2"
      style={{
        left: Math.min(Math.max(tip.x, 90), window.innerWidth - 90),
        top: flip ? tip.y + 28 : undefined,
        bottom: flip ? undefined : window.innerHeight - tip.y + 8,
        transform: 'translateX(-50%)',
      }}
    >
      {tip.text}
    </div>
  );
}
