import { useCallback, useEffect, useState } from 'react';
import type { SessionDiagnostics } from '@agy-acp/shared';
import { LONG_SESSION_STEP_THRESHOLD } from '@agy-acp/shared';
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
    <div className="flex items-start justify-between gap-3 py-1 text-body-medium">
      <span className="shrink-0 text-on-surface-variant">{label}</span>
      <span className="min-w-0 break-all text-right font-mono text-on-surface">{value}</span>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl bg-surface-container p-3.5">
      <h4 className="mb-2 text-title-small font-medium text-on-surface">{title}</h4>
      {children}
    </section>
  );
}

/**
 * The worker behind this session: one `agy acp` process per session.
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

  useEffect(() => {
    const timer = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (!activeSessionId) {
    return (
      <div className="py-12 text-center text-body-small text-on-surface-variant">
        {t('worker.noSession')}
      </div>
    );
  }

  if (error && !data) {
    return <div className="py-12 text-center text-body-small text-error">{error}</div>;
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center py-12 text-body-small text-on-surface-variant">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
        {t('worker.loading')}
      </div>
    );
  }

  const { worker, agent, config, lastError, agentLog, verdict } = data;
  const configEntries = Object.entries(config).filter(([, value]) => value);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 text-title-small font-medium text-on-surface">
          <Cpu className="h-4 w-4 text-primary" />
          {t('worker.title')}
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="m3-touch m3-state-surface flex h-8 w-8 items-center justify-center rounded-full text-on-surface-variant"
          aria-label={t('worker.refresh')}
          data-tip={t('worker.refresh')}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {verdict && (
        <div
          className={`rounded-2xl p-3.5 ${
            verdict.kind === 'unknown'
              ? 'bg-warning-container text-on-warning-container'
              : 'bg-error-container text-on-error-container'
          }`}
        >
          <div className="mb-1 flex items-center gap-1.5 text-title-small font-medium">
            <Stethoscope className="h-4 w-4 shrink-0" />
            {t(`worker.verdict.${verdict.kind}` as const)}
          </div>
          <div className="break-words text-body-small leading-relaxed opacity-90">
            {t(`worker.verdictHint.${verdict.kind}` as const)}
          </div>
          <div className="mt-2 break-all rounded-lg bg-surface/60 p-2 font-mono text-label-small leading-relaxed text-on-surface">
            {verdict.detail}
          </div>
        </div>
      )}

      {lastError && (
        <div className="rounded-2xl bg-error-container p-3.5 text-on-error-container">
          <div className="mb-1 flex items-center gap-1.5 text-title-small font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {t('worker.lastError')}
          </div>
          <div className="break-words text-body-small leading-relaxed opacity-95">
            {lastError.message}
          </div>
          <div className="mt-1.5 text-label-small opacity-85">
            {new Date(lastError.timestamp).toLocaleString()}
          </div>
        </div>
      )}

      {worker.stepCount !== undefined && worker.stepCount >= LONG_SESSION_STEP_THRESHOLD && (
        <div className="rounded-2xl bg-warning-container p-3.5 text-on-warning-container">
          <div className="mb-1 flex items-center gap-1.5 text-title-small font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {t('worker.longSession')}
          </div>
          <div className="text-body-small leading-relaxed opacity-90">
            {t('worker.longSessionHint', { count: worker.stepCount })}
          </div>
        </div>
      )}

      <Block title={t('worker.workerBlock')}>
        <Row
          label={t('worker.state')}
          value={worker.running ? t('worker.running') : t('worker.stopped')}
        />
        <Row label={t('worker.pid')} value={worker.pid !== null ? String(worker.pid) : '—'} />
        <Row
          label={t('worker.steps')}
          value={worker.stepCount !== undefined ? String(worker.stepCount) : '—'}
        />
        <Row label={t('worker.spawnedAt')} value={worker.spawnedAt ?? '—'} />
        <Row label={t('worker.lastActivity')} value={worker.lastActivityAt ?? '—'} />
        <Row label={t('worker.reapsIn')} value={formatDuration(worker.reapsInSeconds, t)} />
        <Row
          label={t('worker.idleTimeout')}
          value={t('worker.minutes', { count: worker.idleTimeoutMinutes })}
        />
        <Row label={t('worker.args')} value={worker.args.join(' ') || '—'} />
      </Block>

      <Block title={t('worker.agentBlock')}>
        <Row
          label={t('worker.agent')}
          value={agent.name ? `${agent.name} v${agent.version ?? '?'}` : '—'}
        />
        <Row
          label={t('worker.protocol')}
          value={agent.protocolVersion !== null ? String(agent.protocolVersion) : '—'}
        />
        <Row
          label={t('worker.auth')}
          value={agent.authHealthy ? t('worker.authOk') : t('worker.authBad')}
        />
        {!agent.authHealthy && agent.authErrorMessage && (
          <div className="mt-1.5 break-words text-body-small text-error">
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
          <div className="mb-1.5 break-all font-mono text-label-small text-on-surface-variant">
            {agentLog.path}
          </div>
          {agentLog.errors.length > 0 ? (
            <>
              <div className="mb-1 text-label-medium font-medium text-error">
                {t('worker.logErrors')}
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap rounded-xl border border-code-line bg-code-bg p-2.5 font-mono text-label-small leading-relaxed text-code-ink">
                {agentLog.errors.join('\n')}
              </pre>
            </>
          ) : (
            <div className="text-body-small text-on-surface-variant">{t('worker.logClean')}</div>
          )}
          <details className="mt-2">
            <summary className="m3-touch-y cursor-pointer text-label-medium font-medium text-on-surface-variant hover:text-on-surface">
              {t('worker.logTail')}
            </summary>
            <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap rounded-xl border border-code-line bg-code-bg p-2.5 font-mono text-label-small leading-relaxed text-code-ink">
              {agentLog.tail.join('\n')}
            </pre>
          </details>
        </Block>
      )}

      {worker.stderr.length > 0 && (
        <Block title={t('worker.stderrBlock')}>
          <pre className="overflow-x-auto whitespace-pre-wrap rounded-xl border border-code-line bg-code-bg p-2.5 font-mono text-label-small leading-relaxed text-code-ink">
            {worker.stderr.join('\n')}
          </pre>
        </Block>
      )}
    </div>
  );
}
