import { useEffect, useRef, useState } from 'react';
import {
  formatQuotaCountdown,
  quotaGroupMatchesModel,
  quotaRemainingPercent,
  type QuotaBucket,
  type QuotaGroup,
} from '@agy-acp/shared';
import { Gauge, Loader2, RefreshCw, X } from 'lucide-react';
import { useAppStore } from '../../stores/appStore';

function windowLabel(bucket: QuotaBucket): string {
  if (bucket.window === '5h') return '5 小时窗口';
  if (bucket.window === 'weekly') return '每周窗口';
  return bucket.label;
}

function barColor(percent: number | null): string {
  if (percent === null) return 'bg-white/10';
  if (percent <= 5) return 'bg-rose-500';
  if (percent <= 20) return 'bg-amber-500';
  if (percent <= 50) return 'bg-accent';
  return 'bg-emerald-500';
}

function textColor(percent: number | null): string {
  if (percent === null) return 'text-ink-3';
  if (percent <= 5) return 'text-rose-400';
  if (percent <= 20) return 'text-amber-400';
  if (percent <= 50) return 'text-accent';
  return 'text-emerald-400';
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

function sourceLabel(quota: { source?: string; stale?: boolean } | null | undefined): string {
  if (!quota?.source) return '账号接口';
  const base =
    quota.source === 'app'
      ? 'Antigravity 桌面端'
      : quota.source === 'cli_statusline'
        ? 'Antigravity CLI (statusLine)'
        : '账号接口';
  return quota.stale ? `${base}（快照）` : base;
}

/**
 * Compact quota entry next to the composer. Expands into a panel listing every
 * account quota group (5h / weekly windows) with remaining share and reset time.
 */
export function QuotaButton({ modelId }: { modelId?: string }) {
  const quota = useAppStore((s) => s.quota);
  const quotaLoading = useAppStore((s) => s.quotaLoading);
  const refreshQuota = useAppStore((s) => s.refreshQuota);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (quota === null) void refreshQuota();
  }, [quota, refreshQuota]);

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

  const groups = quota?.groups ?? [];
  const percent = lowestPercent(groups);
  const available = quota?.available === true;

  return (
    <div className="relative shrink-0" ref={containerRef}>
      {open && (
        <div className="absolute right-0 bottom-full z-40 mb-2 w-[19rem] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-line bg-raised shadow-2xl shadow-black/50">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-xs font-medium text-ink">账号额度</div>
              <div className="truncate text-[10px] text-ink-3">
                {quota?.updatedAt
                  ? `${sourceLabel(quota)} · ${new Date(quota.updatedAt).toLocaleString('zh-CN', { hour12: false })}`
                  : quotaLoading
                    ? '正在通过 CLI statusLine 获取实时额度...'
                    : '尚未获取到额度数据'}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void refreshQuota(true)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-white/5 hover:text-ink disabled:opacity-40"
                aria-label="刷新额度"
                title="刷新额度"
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
                onClick={() => setOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-white/5 hover:text-ink"
                aria-label="关闭额度面板"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto px-3.5 py-3">
            {available && quota?.stale ? (
              <div className="mb-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-200/90">
                实时额度暂不可达（桌面端未运行且 CLI statusLine 刷新未完成），当前显示的是最近一次快照
                {quota.updatedAt ? `（${new Date(quota.updatedAt).toLocaleString('zh-CN', { hour12: false })}）` : ''}
                。可点击右上角刷新重试。
              </div>
            ) : null}
            {available && quota?.source === 'cli' ? (
              <div className="mb-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-200/90">
                未检测到运行中的桌面端，CLI statusLine 也未获取到额度数据。当前回退为账号接口参考值（可能恒为
                100%，不是真实余额）。
              </div>
            ) : null}
            {!available ? (
              <div className="space-y-1.5">
                <div className="text-xs text-ink-2">{quota?.message ?? '额度数据不可用'}</div>
                <div className="text-[11px] leading-relaxed text-ink-3">
                  额度来自本机 Antigravity CLI 的账号登录状态。请确认已执行 <code>agy acp --login</code>{' '}
                  且 agy_acp 与 CLI 使用同一账号。
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {groups.map((group) => {
                  const active = quotaGroupMatchesModel(group, modelId);
                  return (
                    <div key={group.id} className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[11px] font-medium ${active ? 'text-accent' : 'text-ink'}`}>
                          {group.name}
                        </span>
                        {active && (
                          <span className="rounded bg-accent-soft px-1 py-px text-[9px] font-medium text-accent">
                            当前模型
                          </span>
                        )}
                      </div>
                      {group.description && (
                        <div className="line-clamp-2 text-[10px] leading-relaxed text-ink-3">
                          {group.description}
                        </div>
                      )}
                      {group.buckets.map((bucket) => {
                        const value = quotaRemainingPercent(bucket.remaining);
                        const countdown = formatQuotaCountdown(bucket.resetAt);
                        return (
                          <div key={bucket.id} className="space-y-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="truncate text-[11px] text-ink-2">
                                {windowLabel(bucket)}
                              </span>
                              <span className={`shrink-0 text-[11px] font-medium tabular-nums ${textColor(value)}`}>
                                {value === null ? '--' : `${value}%`}
                              </span>
                            </div>
                            <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
                              <div
                                className={`h-full transition-all ${barColor(value)}`}
                                style={{ width: `${value ?? 0}%` }}
                              />
                            </div>
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="truncate text-[10px] text-ink-3">{bucket.label}</span>
                              <span className="shrink-0 text-[10px] text-ink-3">
                                {bucket.disabled ? '已停用' : (countdown ?? '')}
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
      )}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex min-h-[28px] items-center gap-1.5 rounded-md px-2 py-1 text-[11px] transition-colors ${
          open ? 'bg-white/[0.07] text-ink' : 'text-ink-2 hover:bg-white/[0.04] hover:text-ink'
        }`}
        aria-label="账号额度"
        aria-expanded={open}
        title="账号额度"
      >
        {quotaLoading && !available ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-ink-3" />
        ) : (
          <Gauge className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className={`font-medium tabular-nums ${available ? textColor(percent) : 'text-ink-3'}`}>
          {available ? (percent === null ? '--' : `${percent}%`) : quotaLoading ? '查询中' : '额度'}
        </span>
      </button>
    </div>
  );
}
