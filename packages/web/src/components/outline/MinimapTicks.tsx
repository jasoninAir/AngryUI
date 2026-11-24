import { useEffect, useRef, useState } from 'react';
import { PanelRightOpen } from 'lucide-react';
import { useT } from '../../i18n';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { useAppStore } from '../../stores/appStore';
import { useOutlineStore } from '../../stores/outlineStore';
import { OutlineTree } from './OutlineTree';

/** Tick length per level: a turn is the longest, h3 the shortest. */
const TICK_WIDTH: Record<string, number> = { turn: 18, '1': 14, '2': 10, '3': 6 };

interface Tick {
  id: string;
  top: number;
  width: number;
  active: boolean;
}

/**
 * The silent ruler on the right edge of the reading area: one hairline per
 * turn and per heading, scaled by level, with the entry being read picked
 * out. Hovering it opens a floating outline; the ruler itself never takes
 * layout space, so the text never re-wraps.
 */
export function MinimapTicks() {
  const t = useT();
  const isWide = useMediaQuery('(min-width: 1024px)');
  const inspectorOpen = useAppStore((s) => s.inspectorOpen);
  const inspectorPinned = useAppStore((s) => s.inspectorPinned);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);

  const turns = useOutlineStore((s) => s.turns);
  const activeTurnId = useOutlineStore((s) => s.activeTurnId);
  const activeHeadingId = useOutlineStore((s) => s.activeHeadingId);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewTop, setPreviewTop] = useState(0);
  const closeTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  const openPreview = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setPreviewOpen(true);
  };

  const closePreview = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setPreviewOpen(false);
    }, 200);
  };

  const hidden = !isWide || inspectorOpen || inspectorPinned || turns.length === 0;
  if (hidden) return null;

  const ticks: Tick[] = [];
  for (const turn of turns) {
    // Turns outside the rendered window have no position to draw at.
    if (!Number.isFinite(turn.top)) continue;
    ticks.push({
      id: turn.id,
      top: turn.top,
      width: TICK_WIDTH.turn!,
      active: turn.id === activeTurnId,
    });
    for (const heading of turn.headings) {
      ticks.push({
        id: heading.id,
        top: heading.top,
        width: TICK_WIDTH[String(heading.level)] ?? 6,
        active: heading.id === activeHeadingId,
      });
    }
  }

  return (
    <>
      {/* The ruler lives in the scroll content, so it maps the document. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0" aria-hidden="true">
        {ticks.map((tick) => (
          <span
            key={tick.id}
            className={`absolute right-3 h-px rounded-full transition-colors ${
              tick.active ? 'bg-accent' : 'bg-ink-3'
            }`}
            style={{ top: tick.top, width: tick.width }}
          />
        ))}
      </div>

      {/* The hover area stays pinned while the content scrolls under it. */}
      <div className="pointer-events-none sticky top-0 z-20 h-0 w-full">
        <div
          className="pointer-events-auto absolute right-0 top-0 h-[100dvh] w-12"
          onMouseEnter={openPreview}
          onMouseLeave={closePreview}
          onFocus={openPreview}
          onBlur={closePreview}
          onMouseMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setPreviewTop(Math.min(Math.max(event.clientY - rect.top - 24, 8), rect.height - 120));
          }}
        >
          {previewOpen && (
            <div
              className="glass glass-edge absolute right-full mr-3 w-72 max-h-[70dvh] overflow-y-auto rounded-2xl border border-line p-2 shadow-2xl shadow-black/30"
              style={{ top: previewTop }}
              role="dialog"
              aria-label={t('outline.label')}
            >
              <div className="flex items-center justify-between gap-2 px-1 pb-1">
                <span className="kicker">{t('outline.label')}</span>
                <button
                  type="button"
                  onClick={() => {
                    setInspectorOpen(true, 'outline');
                    closePreview();
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-veil hover:text-ink"
                  aria-label={t('outline.pinToDrawer')}
                  data-tip={t('outline.pinToDrawer')}
                >
                  <PanelRightOpen className="h-3.5 w-3.5" />
                </button>
              </div>
              <OutlineTree variant="popover" />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
