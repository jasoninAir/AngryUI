import { useEffect, useRef, useState } from 'react';
import {
  quotaGroupMatchesModel,
  quotaRemainingPercent,
  type QuotaBucket,
  type QuotaGroup,
} from '@agy-acp/shared';
import { Gauge, Loader2, RefreshCw, X } from 'lucide-react';
import { useT } from '../../i18n';
import { useAppStore } from '../../stores/appStore';

type Translate = ReturnType<typeof useT>;

function windowLabel(t: Translate, bucket: QuotaBucket): string {
  if (bucket.window === '5h') return t('quota.window5h');
  if (bucket.window === 'weekly') return t('quota.windowWeekly');
  return bucket.label;
}

/** Localized reset countdown; mirrors formatQuotaCountdown from @agy-acp/shared. */
function countdownLabel(t: Translate, resetAt: string | null | undefined): string {
  if (!resetAt) return '';
  const target = Date.parse(resetAt);
  if (!Number.isFinite(target)) return '';
  const minutes = Math.round((target - Date.now()) / 60000);
  if (minutes <= 0) return t('quota.countdownReset');
  if (minutes < 60) return t('quota.countdownMin', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest > 0
      ? t('quota.countdownHours', { h: hours, m: rest })
      : t('quota.countdownHoursOnly', { h: hours });
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours > 0
    ? t('quota.countdownDays', { d: days, h: restHours })
    : t('quota.countdownDaysOnly', { d: days });
}

function barColor(percent: number | null): string {
  if (percent === null) return 'bg-track';
  if (percent <= 5) return 'bg-danger';
  if (percent <= 20) return 'bg-warning';
  if (percent <= 50) return 'bg-accent';
  return 'bg-success';
}

function textColor(percent: number | null): string {
  if (percent === null) return 'text-ink-3';
  if (percent <= 5) return 'text-danger';
  if (percent <= 20) return 'text-warning';
  if (percent <= 50) return 'text-accent';
  return 'text-success';
}

function lowestPercent(groups: QuotaGroup[]): number | null {
  const percents = groups
    .flatMap((group) => group.buckets)
    .filter((bucket) => !bucket.disabled)
    .map((bucket) => quotaRemainingPercent(bucket.remaining))
    .filter((value): value is number => value !== null);
  if (percents.length === 0) return null;
  return Math.min(...percents);
}

function sourceLabel(
  t: Translate,
  quota: { source?: string; stale?: boolean } | null | undefined,
): string {
  if (!quota?.source) return t('quota.sourceApi');
  const base =
    quota.source === 'app'
      ? t('quota.sourceApp')
      : quota.source === 'cli_statusline'
        ? t('quota.sourceCli')
        : t('quota.sourceApi');
  return quota.stale ? `${base}${t('quota.staleSuffix')}` : base;
}

/**
 * Compact quota entry next to the composer. Expands into a panel listing every
 * account quota group (5h / weekly windows) with remaining share and reset time.
 */
export function QuotaButton({ modelId }: { modelId?: string }) {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const quota = useAppStore((s) => s.quota);
  const quotaLoading = useAppStore((s) => s.quotaLoading);
  const refreshQuota = useAppStore((s) => s.refreshQuota);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const quotaPanelRequest = useAppStore((s) => s.quotaPanelRequest);

  useEffect(() => {
    if (quota === null) void refreshQuota();
  }, [quota, refreshQuota]);

  // A hotkey asks for the panel; the panel is always in the DOM, so it can
  // open itself without going through the trigger button.
  useEffect(() => {
    if (quotaPanelRequest === 0) return;
    const el = panelRef.current;
    if (!el) return;
    if (!el.matches(':popover-open')) el.showPopover();
  }, [quotaPanelRequest]);

  // The panel is a native popover: Esc and click-outside come from the
  // browser, and it is placed above the button when it opens.
  useEffect(() => {
    const el = panelRef.current;
    const anchor = containerRef.current;
    if (!el || !anchor) return;
    const onToggle = (event: Event) => {
      const toggle = event as ToggleEvent;
      if (toggle.newState === 'open') {
        const rect = anchor.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        el.style.left = `${Math.max(12, Math.min(rect.right - 304, vw - 316))}px`;
        el.style.bottom = `${Math.max(12, vh - rect.top + 8)}px`;
        el.style.maxHeight = `${Math.max(160, Math.min(460, rect.top - 24))}px`;
        setOpen(true);
      } else {
        setOpen(false);
      }
    };
    el.addEventListener('toggle', onToggle);
    return () => el.removeEventListener('toggle', onToggle);
  }, []);

  const groups = quota?.groups ?? [];
  const percent = lowestPercent(groups);
  const available = quota?.available === true;

  return (
    <div className="relative shrink-0" ref={containerRef}>
      <div
        id="quota-panel"
        ref={panelRef}
        popover="auto"
        className="popover-anchored z-40 w-[19rem] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-line bg-raised shadow-2xl shadow-black/50"
      >
          <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-xs font-medium text-ink">{t('quota.panel')}</div>
              <div className="truncate text-[0.625rem] text-ink-3">
                {quota?.updatedAt
                  ? `${sourceLabel(t, quota)} · ${new Date(quota.updatedAt).toLocaleString(locale, { hour12: false })}`
                  : quotaLoading
                    ? t('quota.loadingLive')
                    : t('quota.noData')}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void refreshQuota(true)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-veil hover:text-ink disabled:opacity-40"
                aria-label={t('quota.refresh')}
                data-tip={t('quota.refresh')}
                disabled={quotaLoading}
              >
                {quotaLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => panelRef.current?.hidePopover()}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-veil hover:text-ink"
                aria-label={t('quota.close')}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto px-3.5 py-3">
            {available && quota?.stale ? (
              <div className="mb-3 rounded-lg border border-warning/25 bg-warning/10 px-2.5 py-2 text-[0.6875rem] leading-relaxed text-warning/90">
                {t('quota.staleNotice', {
                  time: quota.updatedAt
                    ? new Date(quota.updatedAt).toLocaleString(locale, { hour12: false })
                    : '-',
                })}
              </div>
            ) : null}
            {available && quota?.source === 'cli' ? (
              <div className="mb-3 rounded-lg border border-warning/25 bg-warning/10 px-2.5 py-2 text-[0.6875rem] leading-relaxed text-warning/90">
                {t('quota.cliFallback')}
              </div>
            ) : null}
            {!available ? (
              <div className="space-y-1.5">
                <div className="text-xs text-ink-2">{quota?.message ?? t('quota.unavailable')}</div>
                <div className="text-[0.6875rem] leading-relaxed text-ink-3">{t('quota.loginHint')}</div>
              </div>
            ) : (
              <div className="space-y-3">
                {groups.map((group) => {
                  const active = quotaGroupMatchesModel(group, modelId);
                  return (
                    <div key={group.id} className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[0.6875rem] font-medium ${active ? 'text-accent' : 'text-ink'}`}>
                          {group.name}
                        </span>
                        {active && (
                          <span className="rounded bg-accent-soft px-1 py-px text-[0.5625rem] font-medium text-accent">
                            {t('quota.currentModel')}
                          </span>
                        )}
                      </div>
                      {group.description && (
                        <div className="line-clamp-2 text-[0.625rem] leading-relaxed text-ink-3">
                          {group.description}
                        </div>
                      )}
                      {group.buckets.map((bucket) => {
                        const value = quotaRemainingPercent(bucket.remaining);
                        const countdown = countdownLabel(t, bucket.resetAt);
                        return (
                          <div key={bucket.id} className="space-y-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="truncate text-[0.6875rem] text-ink-2">
                                {windowLabel(t, bucket)}
                              </span>
                              <span className={`shrink-0 text-[0.6875rem] font-medium tabular-nums ${textColor(value)}`}>
                                {value === null ? '--' : `${value}%`}
                              </span>
                            </div>
                            <div className="h-1 w-full overflow-hidden rounded-full bg-track">
                              <div
                                className={`h-full transition-all ${barColor(value)}`}
                                style={{ width: `${value ?? 0}%` }}
                              />
                            </div>
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="truncate text-[0.625rem] text-ink-3">{bucket.label}</span>
                              <span className="shrink-0 text-[0.625rem] text-ink-3">
                                {bucket.disabled ? t('quota.disabled') : countdown}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

      <button
        type="button"
        popoverTarget="quota-panel"
        className={`inline-flex min-h-[26px] items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[0.6875rem] transition-colors ${
          open ? 'bg-veil-strong text-ink' : 'text-ink-2 hover:bg-veil hover:text-ink'
        }`}
        aria-label={t('quota.panel')}
        aria-expanded={open}
        data-tip={t('quota.panel')}
      >
        {quotaLoading && !available ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-ink-3" />
        ) : (
          <Gauge className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className={`font-medium tabular-nums ${available ? textColor(percent) : 'text-ink-3'}`}>
          {available ? (percent === null ? '--' : `${percent}%`) : quotaLoading ? t('quota.querying') : t('quota.label')}
        </span>
      </button>
    </div>
  );
}
