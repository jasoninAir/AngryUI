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
import { useIsDesktopBrowser } from '../../lib/device';

type Translate = ReturnType<typeof useT>;

function windowLabel(t: Translate, bucket: QuotaBucket): string {
  if (bucket.window === '5h') return t('quota.window5h');
  if (bucket.window === 'weekly') return t('quota.windowWeekly');
  return bucket.label;
}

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
  if (percent === null) return 'bg-surface-container-highest';
  if (percent <= 5) return 'bg-error';
  if (percent <= 20) return 'bg-warning';
  if (percent <= 50) return 'bg-primary';
  return 'bg-success';
}

function textColor(percent: number | null): string {
  if (percent === null) return 'text-on-surface-variant';
  if (percent <= 5) return 'text-error';
  if (percent <= 20) return 'text-warning';
  if (percent <= 50) return 'text-primary';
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
 * Compact quota entry next to the composer. Expands into an M3 elevated menu
 * listing every account quota group (5h / weekly windows).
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
  // The status bar is thin on a phone, so the chip gives up its touch padding.
  const isDesktop = useIsDesktopBrowser();

  useEffect(() => {
    if (quota === null) void refreshQuota();
  }, [quota, refreshQuota]);

  useEffect(() => {
    if (quotaPanelRequest === 0) return;
    const el = panelRef.current;
    if (!el) return;
    if (!el.matches(':popover-open')) el.showPopover();
  }, [quotaPanelRequest]);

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
        className="popover-anchored z-40 w-[19rem] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border border-outline-variant/60 bg-surface-container shadow-level-3"
      >
        <div className="flex items-center justify-between gap-2 border-b border-outline-variant px-4 py-3">
          <div className="min-w-0">
            <div className="text-title-small font-medium text-on-surface">{t('quota.panel')}</div>
            <div className="truncate text-label-small text-on-surface-variant">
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
              className="m3-touch m3-state-surface flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant disabled:opacity-38"
              aria-label={t('quota.refresh')}
              data-tip={t('quota.refresh')}
              disabled={quotaLoading}
            >
              {quotaLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => panelRef.current?.hidePopover()}
              className="m3-touch m3-state-surface flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant"
              aria-label={t('quota.close')}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="max-h-72 overflow-y-auto px-4 py-3">
          {available && quota?.stale ? (
            <div className="mb-3 rounded-xl border border-warning/40 bg-warning-container px-3 py-2 text-body-small leading-relaxed text-on-warning-container">
              {t('quota.staleNotice', {
                time: quota.updatedAt
                  ? new Date(quota.updatedAt).toLocaleString(locale, { hour12: false })
                  : '-',
              })}
            </div>
          ) : null}
          {available && quota?.source === 'cli' ? (
            <div className="mb-3 rounded-xl border border-warning/40 bg-warning-container px-3 py-2 text-body-small leading-relaxed text-on-warning-container">
              {t('quota.cliFallback')}
            </div>
          ) : null}
          {!available ? (
            <div className="space-y-1.5">
              <div className="text-body-medium text-on-surface-variant">
                {quota?.message ?? t('quota.unavailable')}
              </div>
              <div className="text-body-small leading-relaxed text-on-surface-variant">
                {t('quota.loginHint')}
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              {groups.map((group) => {
                const active = quotaGroupMatchesModel(group, modelId);
                return (
                  <div key={group.id} className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-label-large font-medium ${
                          active ? 'text-primary' : 'text-on-surface'
                        }`}
                      >
                        {group.name}
                      </span>
                      {active && (
                        <span className="rounded-full bg-primary-container px-2 py-0.5 text-label-small font-medium text-on-primary-container">
                          {t('quota.currentModel')}
                        </span>
                      )}
                    </div>
                    {group.description && (
                      <div className="line-clamp-2 text-label-small leading-relaxed text-on-surface-variant">
                        {group.description}
                      </div>
                    )}
                    {group.buckets.map((bucket) => {
                      const value = quotaRemainingPercent(bucket.remaining);
                      const countdown = countdownLabel(t, bucket.resetAt);
                      return (
                        <div key={bucket.id} className="space-y-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-body-small text-on-surface-variant">
                              {windowLabel(t, bucket)}
                            </span>
                            <span
                              className={`shrink-0 text-label-medium font-medium tabular-nums ${textColor(value)}`}
                            >
                              {value === null ? '--' : `${value}%`}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-highest">
                            <div
                              className={`h-full transition-all ${barColor(value)}`}
                              style={{ width: `${value ?? 0}%` }}
                            />
                          </div>
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-label-small text-on-surface-variant">
                              {bucket.label}
                            </span>
                            <span className="shrink-0 text-label-small text-on-surface-variant">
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
        className={`inline-flex items-center gap-1 rounded-lg text-label-medium transition-colors ${
          isDesktop
            ? 'm3-touch-y min-h-[32px] gap-1.5 px-2 py-0.5'
            : 'min-h-[28px] px-1.5 py-0 text-label-small'
        } ${
          open
            ? 'bg-secondary-container text-on-secondary-container'
            : 'm3-state-surface text-on-surface-variant'
        }`}
        aria-label={t('quota.panel')}
        aria-expanded={open}
        data-tip={t('quota.panel')}
      >
        {quotaLoading && !available ? (
          <Loader2
            className={`shrink-0 animate-spin text-primary ${isDesktop ? 'h-3.5 w-3.5' : 'h-3 w-3'}`}
          />
        ) : (
          <Gauge className={`shrink-0 ${isDesktop ? 'h-3.5 w-3.5' : 'h-3 w-3'}`} />
        )}
        <span
          className={`font-medium tabular-nums ${
            available ? textColor(percent) : 'text-on-surface-variant'
          }`}
        >
          {available
            ? percent === null
              ? '--'
              : `${percent}%`
            : quotaLoading
              ? t('quota.querying')
              : t('quota.label')}
        </span>
      </button>
    </div>
  );
}
