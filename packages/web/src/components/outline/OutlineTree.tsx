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
export function OutlineTree({
  variant = 'panel',
  followActive = false,
  onPickTurn,
}: OutlineTreeProps) {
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
      <div className="px-3 py-6 text-center text-body-small text-on-surface-variant">
        {t('outline.empty')}
      </div>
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
            <button
              type="button"
              onClick={() => {
                requestJump(`outline-turn-${turn.id}`);
                if (hasHeadings) toggleTurn(turn.id);
                onPickTurn?.(turn.id);
              }}
              className={`m3-touch-y flex min-h-[36px] w-full items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                variant === 'popover' ? 'text-body-small' : 'text-body-medium'
              } ${
                isActiveTurn
                  ? 'bg-secondary-container font-medium text-on-secondary-container'
                  : 'm3-state-surface text-on-surface-variant'
              }`}
            >
              {hasHeadings ? (
                isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                )
              ) : (
                <span className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">{turn.label || t('outline.reply')}</span>
              {isStreaming && turn === turns[turns.length - 1] && (
                <span
                  className="ml-auto h-2 w-2 shrink-0 animate-pulse rounded-full bg-primary"
                  aria-label={t('outline.streaming')}
                />
              )}
            </button>

            {isExpanded && hasHeadings && (
              <div className="mt-0.5 ml-3 space-y-0.5 border-l border-outline-variant pl-1.5">
                {turn.headings.map((heading) => {
                  const isActive = heading.id === activeHeadingId;
                  return (
                    <button
                      key={heading.id}
                      type="button"
                      ref={isActive ? activeRef : undefined}
                      onClick={() => requestJump(heading.id)}
                      className={`m3-touch-y flex min-h-[32px] w-full items-center rounded-lg py-1 pr-2 text-left transition-colors ${
                        variant === 'popover' ? 'text-label-small' : 'text-body-small'
                      } ${
                        isActive
                          ? 'bg-secondary-container/80 font-medium text-on-secondary-container'
                          : 'm3-state-surface text-on-surface-variant'
                      }`}
                      style={{ paddingLeft: 8 + (heading.level - 1) * 10 }}
                      data-tip={heading.text}
                    >
                      <span className="truncate">{heading.text}</span>
                    </button>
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
