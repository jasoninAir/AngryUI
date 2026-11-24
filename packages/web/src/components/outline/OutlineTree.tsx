import { useEffect, useRef } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useT } from '../../i18n';
import { useAppStore } from '../../stores/appStore';
import { useOutlineStore } from '../../stores/outlineStore';

export interface OutlineTreeProps {
  /** `panel` for the drawer, `popover` for the hover card and the menu. */
  variant?: 'panel' | 'popover';
  /** Keeps the active entry inside the visible area of a long list. */
  followActive?: boolean;
  /** Called with the message id when a turn row is picked. */
  onPickTurn?: (messageId: string) => void;
}

/**
 * The reading outline: one row per conversation turn, with the headings of
 * the turn that is being read expanded underneath it.
 */
export function OutlineTree({ variant = 'panel', followActive = false, onPickTurn }: OutlineTreeProps) {
  const t = useT();
  const turns = useOutlineStore((s) => s.turns);
  const activeTurnId = useOutlineStore((s) => s.activeTurnId);
  const activeHeadingId = useOutlineStore((s) => s.activeHeadingId);
  const expandedTurnIds = useOutlineStore((s) => s.expandedTurnIds);
  const toggleTurn = useOutlineStore((s) => s.toggleTurn);
  const requestJump = useOutlineStore((s) => s.requestJump);
  const sessionStatus = useAppStore((s) => {
    const id = s.activeSessionId;
    return id ? s.snapshots[id]?.status : undefined;
  });
  const isStreaming = sessionStatus === 'running';

  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!followActive || !activeRef.current) return;
    activeRef.current.scrollIntoView({ block: 'nearest' });
  }, [activeHeadingId, activeTurnId, followActive]);

  if (turns.length === 0) {
    return (
      <div className="px-3 py-6 text-center text-xs text-ink-3">{t('outline.empty')}</div>
    );
  }

  return (
    <nav aria-label={t('outline.label')} className="space-y-0.5 py-1">
      {turns.map((turn) => {
        const isActiveTurn = turn.id === activeTurnId;
        const isExpanded = isActiveTurn || expandedTurnIds.includes(turn.id);
        const hasHeadings = turn.headings.length > 0;
        return (
          <div key={turn.id}>
            <div className="relative">
              {isActiveTurn && (
                <span className="absolute top-1 bottom-1 left-0 w-0.5 rounded-full bg-accent" />
              )}
              <button
                type="button"
                onClick={() => {
                  requestJump(`outline-turn-${turn.id}`);
                  if (hasHeadings) toggleTurn(turn.id);
                  onPickTurn?.(turn.id);
                }}
                className={`flex min-h-[32px] w-full items-center gap-1 rounded-lg py-1 pr-2 pl-2.5 text-left transition-colors hover:bg-veil ${
                  variant === 'popover' ? 'text-caption' : 'text-footnote'
                } ${isActiveTurn ? 'text-ink' : 'text-ink-2 opacity-80 hover:opacity-100'}`}
              >
                {hasHeadings ? (
                  isExpanded ? (
                    <ChevronDown className="h-3 w-3 shrink-0 text-ink-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3 shrink-0 text-ink-3" />
                  )
                ) : (
                  <span className="h-3 w-3 shrink-0" />
                )}
                <span className="truncate">{turn.label || t('outline.reply')}</span>
                {isStreaming && turn === turns[turns.length - 1] && (
                  <span
                    className="ml-auto h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent"
                    aria-label={t('outline.streaming')}
                  />
                )}
              </button>
            </div>

            {isExpanded && hasHeadings && (
              <div className="mt-0.5 ml-3 space-y-0.5 border-l border-line pl-1.5">
                {turn.headings.map((heading) => {
                  const isActive = heading.id === activeHeadingId;
                  return (
                    <div key={heading.id} className="relative">
                      {isActive && (
                        <span className="absolute top-1 bottom-1 left-0 w-0.5 rounded-full bg-accent" />
                      )}
                      <button
                        type="button"
                        ref={isActive ? activeRef : undefined}
                        onClick={() => requestJump(heading.id)}
                        className={`flex min-h-[26px] w-full items-center rounded-md py-0.5 pr-2 pl-2 text-left transition-colors hover:bg-veil ${
                          variant === 'popover' ? 'text-caption-2' : 'text-caption'
                        } ${isActive ? 'text-ink' : 'text-ink-2 opacity-80 hover:opacity-100'}`}
                        style={{ paddingLeft: 8 + (heading.level - 1) * 10 }}
                        data-tip={heading.text}
                      >
                        <span className="truncate">{heading.text}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
