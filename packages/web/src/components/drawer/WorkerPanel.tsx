import { useCallback, useEffect, useState } from 'react';
import type { SessionDiagnostics } from '@agy-acp/shared';
import { AlertTriangle, Cpu, Loader2, RefreshCw, Stethoscope } from 'lucide-react';
import { useT } from '../../i18n';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';

function formatDuration(seconds: number | null, t: ReturnType<typeof useT>): string {
  if (seconds === null) return '—';
  if (seconds < 60) return t('worker.seconds', { count: seconds });
  const minutes = Math.floor(seconds / 60);
  return t('worker.minutes', { count: minutes });
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1">
      <span className="shrink-0 text-ink-3">{label}</span>
      <span className="min-w-0 break-all text-right font-mono text-ink">{value}</span>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-canvas/40 p-3">
      <h4 className="mb-1.5 text-ink">{title}</h4>
      {children}
    </section>
  );
}

/**
 * The worker behind this session: one `agy acp` process per session, spawned
 * by the server, talking to Google on its own.
 *
 * This panel exists because a failed turn usually fails inside that process,
 * not in the console: the agent's own log is the only place the upstream
 * reason (region, auth, quota) shows up.
 */
export function WorkerPanel() {
  const t = useT();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const [data, setData] = useState<SessionDiagnostics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!activeSessionId) {
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setData(await api.fetchSessionDiagnostics(activeSessionId));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('worker.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [activeSessionId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // The reclaim countdown is only meaningful live, so refresh it periodically.
  useEffect(() => {
    const timer = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (!activeSessionId) {
    return <div className="py-12 text-center text-xs text-ink-3">{t('worker.noSession')}</div>;
  }

  if (error && !data) {
    return <div className="py-12 text-center text-xs text-danger">{error}</div>;
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center py-12 text-xs text-ink-2">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        {t('worker.loading')}
      </div>
    );
  }

  const { worker, agent, config, lastError, agentLog, verdict } = data;
  const configEntries = Object.entries(config).filter(([, value]) => value);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs text-ink">
          <Cpu className="h-3.5 w-3.5 text-accent" />
          {t('worker.title')}
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-veil hover:text-ink"
          aria-label={t('worker.refresh')}
          data-tip={t('worker.refresh')}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {verdict && (
        <div
          className={`rounded-xl border p-3 ${
            verdict.kind === 'unknown'
              ? 'border-warning/40 bg-warning/10'
              : 'border-danger/40 bg-danger/10'
          }`}
        >
          <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-ink">
            <Stethoscope className="h-3.5 w-3.5 shrink-0 text-accent" />
            {t(`worker.verdict.${verdict.kind}` as const)}
          </div>
          <div className="break-words text-[0.6875rem] leading-relaxed text-ink-2">
            {t(`worker.verdictHint.${verdict.kind}` as const)}
          </div>
          <div className="mt-1.5 break-all rounded bg-black/10 p-1.5 font-mono text-[0.625rem] leading-relaxed text-ink-3">
            {verdict.detail}
          </div>
        </div>
      )}

      {lastError && (
        <div className="rounded-xl border border-danger/40 bg-danger/10 p-3">
          <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-danger">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {t('worker.lastError')}
          </div>
          <div className="break-words text-[0.6875rem] leading-relaxed text-ink-2">
            {lastError.message}
          </div>
          <div className="mt-1 text-[0.625rem] text-ink-3">
            {new Date(lastError.timestamp).toLocaleString()}
          </div>
        </div>
      )}

      <Block title={t('worker.workerBlock')}>
        <Row label={t('worker.state')} value={worker.running ? t('worker.running') : t('worker.stopped')} />
        <Row label={t('worker.pid')} value={worker.pid !== null ? String(worker.pid) : '—'} />
        <Row label={t('worker.spawnedAt')} value={worker.spawnedAt ?? '—'} />
        <Row label={t('worker.lastActivity')} value={worker.lastActivityAt ?? '—'} />
        <Row
          label={t('worker.reapsIn')}
          value={formatDuration(worker.reapsInSeconds, t)}
        />
        <Row label={t('worker.idleTimeout')} value={t('worker.minutes', { count: worker.idleTimeoutMinutes })} />
        <Row label={t('worker.args')} value={worker.args.join(' ') || '—'} />
      </Block>

      <Block title={t('worker.agentBlock')}>
        <Row
          label={t('worker.agent')}
          value={agent.name ? `${agent.name} v${agent.version ?? '?'}` : '—'}
        />
        <Row label={t('worker.protocol')} value={agent.protocolVersion !== null ? String(agent.protocolVersion) : '—'} />
        <Row
          label={t('worker.auth')}
          value={agent.authHealthy ? t('worker.authOk') : t('worker.authBad')}
        />
        {!agent.authHealthy && agent.authErrorMessage && (
          <div className="mt-1 break-words text-[0.6875rem] text-danger">
            {agent.authErrorMessage}
          </div>
        )}
      </Block>

      {configEntries.length > 0 && (
        <Block title={t('worker.configBlock')}>
          {configEntries.map(([id, value]) => (
            <Row key={id} label={id} value={value} />
          ))}
        </Block>
      )}

      {agentLog && (
        <Block title={t('worker.logBlock')}>
          <div className="mb-1.5 break-all font-mono text-[0.625rem] text-ink-3">
            {agentLog.path}
          </div>
          {agentLog.errors.length > 0 ? (
            <>
              <div className="mb-1 text-[0.6875rem] font-medium text-danger">
                {t('worker.logErrors')}
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-veil/40 p-2 font-mono text-[0.625rem] leading-relaxed text-ink-2">
                {agentLog.errors.join('\n')}
              </pre>
            </>
          ) : (
            <div className="text-[0.6875rem] text-ink-3">{t('worker.logClean')}</div>
          )}
          <details className="mt-2">
            <summary className="cursor-pointer text-[0.6875rem] text-ink-3">
              {t('worker.logTail')}
            </summary>
            <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded-lg bg-veil/40 p-2 font-mono text-[0.625rem] leading-relaxed text-ink-2">
              {agentLog.tail.join('\n')}
            </pre>
          </details>
        </Block>
      )}

      {worker.stderr.length > 0 && (
        <Block title={t('worker.stderrBlock')}>
          <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-veil/40 p-2 font-mono text-[0.625rem] leading-relaxed text-ink-2">
            {worker.stderr.join('\n')}
          </pre>
        </Block>
      )}
    </div>
  );
}
