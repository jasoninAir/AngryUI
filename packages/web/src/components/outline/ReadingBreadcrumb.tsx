import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useT } from '../../i18n';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { useOutlineStore } from '../../stores/outlineStore';
import { OutlineTree } from './OutlineTree';

/**
 * Narrow screens have no room for the ruler, so the reading position is
 * shown as a single line above the conversation. Tapping it opens the
 * outline as a floating menu.
 *
 * The bar lives inside the scroller so it can stick below the top bar, and
 * it measures that bar rather than guessing its height (the safe-area inset
 * changes it from device to device).
 */
export function ReadingBreadcrumb() {
  const t = useT();
  const isWide = useMediaQuery('(min-width: 1024px)');
  const turns = useOutlineStore((s) => s.turns);
  const activeTurnId = useOutlineStore((s) => s.activeTurnId);
  const activeHeadingId = useOutlineStore((s) => s.activeHeadingId);

  const [open, setOpen] = useState(false);
  const [topInset, setTopInset] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const header = document.querySelector<HTMLElement>('[data-topbar]');
    if (!header) return;
    const update = () => setTopInset(header.getBoundingClientRect().height);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (isWide || turns.length === 0) return null;

  const turn = turns.find((item) => item.id === activeTurnId) ?? null;
  const heading = turn?.headings.find((item) => item.id === activeHeadingId) ?? null;

  return (
    <div ref={containerRef} className="sticky z-20 w-full" style={{ top: topInset }}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="glass glass-edge flex h-8 w-full items-center gap-1.5 border-b border-[0.5px] border-line px-3 text-left text-caption text-ink-2"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <span className="truncate text-ink-3">{turn?.label || t('outline.label')}</span>
        {heading && (
          <>
            <span className="shrink-0 text-ink-3">/</span>
            <span className="min-w-0 flex-1 truncate text-ink">{heading.text}</span>
          </>
        )}
        <ChevronDown
          className={`ml-auto h-3 w-3 shrink-0 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="glass glass-edge absolute inset-x-2 top-full z-30 mt-1 max-h-[60dvh] overflow-y-auto rounded-2xl border border-line p-2 shadow-2xl shadow-black/30"
        >
          <OutlineTree variant="popover" onPickTurn={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
