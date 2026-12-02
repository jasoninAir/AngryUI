import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_IDLE_TIMEOUT_MINUTES,
  MAX_IDLE_TIMEOUT_MINUTES,
  MIN_IDLE_TIMEOUT_MINUTES,
  parseAutoCompactOverride,
  type GlobalPromptResponse,
} from '@agy-acp/shared';
import { FileText, RefreshCw, ShieldOff } from 'lucide-react';
import { useT } from '../../i18n';
import { wsStatusLabel as wsStatusText } from '../../lib/wsStatusLabel';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import { M3Switch } from '../common/M3Switch';
import { FileViewer } from '../drawer/FileViewer';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer';
import { ScrollablePre } from '../markdown/ScrollablePre';

/** The agent branch: permissions, defaults and the ACP connection details. */

/** Shortcuts for the auto-compact threshold; the empty one is the CLI default. */
const AUTO_COMPACT_PRESETS = ['', '200K', '300K', '500K', '30%'];

export function SettingsAgentSection() {
  const t = useT();
  const health = useAppStore((s) => s.health);
  const wsStatus = useAppStore((s) => s.wsStatus);
  const refreshHealth = useAppStore((s) => s.refreshHealth);
  const setDangerouslySkipPermissions = useAppStore((s) => s.setDangerouslySkipPermissions);
  const setSessionDefaults = useAppStore((s) => s.setSessionDefaults);
  const setIdleTimeoutMinutes = useAppStore((s) => s.setIdleTimeoutMinutes);
  const setAutoCompactOverride = useAppStore((s) => s.setAutoCompactOverride);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [savedHint, setSavedHint] = useState<string | null>(null);
  const [draftDefaults, setDraftDefaults] = useState<Record<string, string>>(
    () => health?.sessionDefaults ?? {},
  );
  const [idleDraft, setIdleDraft] = useState(
    () => health?.configSummary.idleTimeoutMinutes ?? DEFAULT_IDLE_TIMEOUT_MINUTES,
  );
  const [savingIdle, setSavingIdle] = useState(false);
  const [idleError, setIdleError] = useState<string | null>(null);
  const [idleSavedHint, setIdleSavedHint] = useState<string | null>(null);
  const [compactDraft, setCompactDraft] = useState(() => health?.autoCompactOverride ?? '');
  const [savingCompact, setSavingCompact] = useState(false);
  const [compactError, setCompactError] = useState<string | null>(null);
  const [compactSavedHint, setCompactSavedHint] = useState<string | null>(null);
  const [globalPrompt, setGlobalPrompt] = useState<GlobalPromptResponse | null>(null);
  const [promptLoading, setPromptLoading] = useState(false);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const promptDialogRef = useRef<HTMLDialogElement | null>(null);

  const loadGlobalPrompt = useCallback(async () => {
    setPromptLoading(true);
    setPromptError(null);
    try {
      setGlobalPrompt(await api.fetchGlobalPrompt());
    } catch (err) {
      setPromptError(err instanceof Error ? err.message : t('settings.saveFailed'));
    } finally {
      setPromptLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadGlobalPrompt();
  }, [loadGlobalPrompt]);

  useEffect(() => {
    const el = promptDialogRef.current;
    if (!el) return;
    if (promptOpen && !el.open) el.showModal();
    else if (!promptOpen && el.open) el.close();
  }, [promptOpen]);

  // The server owns the value; the field follows it whenever it changes.
  useEffect(() => {
    setIdleDraft(health?.configSummary.idleTimeoutMinutes ?? DEFAULT_IDLE_TIMEOUT_MINUTES);
  }, [health?.configSummary.idleTimeoutMinutes]);

  useEffect(() => {
    setCompactDraft(health?.autoCompactOverride ?? '');
  }, [health?.autoCompactOverride]);

  const defaultOptionLabel = (id: string, fallback: string): string => {
    if (id === 'model') return t('settings.defaultModel');
    if (id === 'thought_level') return t('settings.defaultThought');
    if (id === 'mode') return t('settings.defaultMode');
    return fallback;
  };

  const catalogOptions = useMemo(
    () =>
      (health?.configOptionCatalog ?? []).filter(
        (option) => option.id === 'model' || option.id === 'thought_level' || option.id === 'mode',
      ),
    [health?.configOptionCatalog],
  );

  const saveDefaults = async () => {
    setSavingDefaults(true);
    setSavedHint(null);
    try {
      const cleaned = Object.fromEntries(
        Object.entries(draftDefaults).filter(([, value]) => value.length > 0),
      );
      await setSessionDefaults(cleaned);
      setSavedHint(t('settings.saved'));
      setTimeout(() => setSavedHint(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.saveFailed'));
    } finally {
      setSavingDefaults(false);
    }
  };

  const skipPermissions = health?.dangerouslySkipPermissions ?? true;

  const saveIdleTimeout = async () => {
    const minutes = Math.round(idleDraft);
    if (
      !Number.isFinite(minutes) ||
      minutes < MIN_IDLE_TIMEOUT_MINUTES ||
      minutes > MAX_IDLE_TIMEOUT_MINUTES
    ) {
      setIdleError(
        t('settings.idleTimeoutRange', {
          min: MIN_IDLE_TIMEOUT_MINUTES,
          max: MAX_IDLE_TIMEOUT_MINUTES,
        }),
      );
      return;
    }
    setSavingIdle(true);
    setIdleError(null);
    try {
      await setIdleTimeoutMinutes(minutes);
      setIdleSavedHint(t('settings.idleTimeoutSaved'));
      setTimeout(() => setIdleSavedHint(null), 2500);
    } catch (err) {
      setIdleError(err instanceof Error ? err.message : t('settings.saveFailed'));
    } finally {
      setSavingIdle(false);
    }
  };

  const saveAutoCompact = async (value?: string) => {
    const raw = value ?? compactDraft;
    const parsed = parseAutoCompactOverride(raw);
    if (!parsed.ok) {
      setCompactError(parsed.error);
      return;
    }
    setSavingCompact(true);
    setCompactError(null);
    try {
      await setAutoCompactOverride(raw.trim());
      setCompactDraft(raw.trim());
      setCompactSavedHint(t('settings.autoCompactSaved'));
      setTimeout(() => setCompactSavedHint(null), 2500);
    } catch (err) {
      setCompactError(err instanceof Error ? err.message : t('settings.saveFailed'));
    } finally {
      setSavingCompact(false);
    }
  };

  const toggleSkipPermissions = async () => {
    setSaving(true);
    setError(null);
    try {
      await setDangerouslySkipPermissions(!skipPermissions);
      await refreshHealth();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <section className="py-4 first:pt-0">
        <div className="mb-1 text-title-small font-medium text-on-surface">
          {t('settings.defaultsTitle')}
        </div>
        <div className="mb-3 text-body-small leading-relaxed text-on-surface-variant">
          {t('settings.defaultsHint')}
        </div>
        <div className="space-y-2.5">
          {catalogOptions.map((option) => (
            <div key={option.id} className="flex items-center justify-between gap-3">
              <label
                htmlFor={`default-opt-${option.id}`}
                className="w-24 shrink-0 text-label-large text-on-surface-variant"
              >
                {defaultOptionLabel(option.id, option.name)}
              </label>
              <select
                id={`default-opt-${option.id}`}
                value={draftDefaults[option.id] ?? ''}
                onChange={(e) =>
                  setDraftDefaults((prev) => ({ ...prev, [option.id]: e.target.value }))
                }
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-medium text-on-surface transition-shadow focus:border-outline focus:shadow-level-1 focus:outline-none"
              >
                <option value="">{t('settings.followCli')}</option>
                {option.options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {catalogOptions.length === 0 && (
            <div className="text-body-small text-on-surface-variant">{t('settings.noCatalog')}</div>
          )}
        </div>
        <div className="mt-4 flex items-center justify-end gap-3">
          {savedHint && <span className="text-label-medium font-medium text-success">{savedHint}</span>}
          <button
            type="button"
            disabled={savingDefaults}
            onClick={() => void saveDefaults()}
            className="m3-touch m3-state-primary min-h-[40px] rounded-full bg-primary px-5 text-label-large font-medium text-on-primary disabled:bg-on-surface/12 disabled:text-on-surface/38"
          >
            {t('settings.saveDefaults')}
          </button>
        </div>
      </section>

      <section className="py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-title-small font-medium text-on-surface">
              <ShieldOff className="h-4 w-4 text-warning" />
              {t('settings.skipAll')}
            </div>
            <div className="mt-1 text-body-small leading-relaxed text-on-surface-variant">
              {t('settings.skipAllHint')}
            </div>
          </div>
          <M3Switch
            label={t('settings.skipAll')}
            checked={skipPermissions}
            disabled={saving}
            onChange={() => void toggleSkipPermissions()}
          />
        </div>
        <div className="mt-2 text-body-small text-on-surface-variant">
          {skipPermissions ? t('settings.skipOn') : t('settings.skipOff')}
        </div>
        {error && <div className="mt-1.5 text-body-small text-error">{error}</div>}
      </section>

      {health?.agyBinPath && (
        <section className="py-4">
          <div className="mb-1 text-label-medium text-on-surface-variant">
            {t('settings.agyPath')}
          </div>
          <div className="break-all font-mono text-body-small text-on-surface">
            {health.agyBinPath}
          </div>
        </section>
      )}

      <section className="py-4">
        <div className="mb-1 text-title-small font-medium text-on-surface">
          {t('settings.idleTimeout')}
        </div>
        <div className="mb-3 text-body-small leading-relaxed text-on-surface-variant">
          {t('settings.idleTimeoutHint')}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="number"
            inputMode="numeric"
            min={MIN_IDLE_TIMEOUT_MINUTES}
            max={MAX_IDLE_TIMEOUT_MINUTES}
            value={idleDraft}
            onChange={(e) => setIdleDraft(Number(e.target.value))}
            aria-label={t('settings.idleTimeout')}
            className="min-h-[44px] w-28 rounded-xl border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-medium text-on-surface focus:border-outline focus:shadow-level-1 focus:outline-none"
          />
          <span className="text-body-small text-on-surface-variant">
            {t('settings.minutes', { count: idleDraft })}
          </span>
          <button
            type="button"
            disabled={savingIdle}
            onClick={() => void saveIdleTimeout()}
            className="m3-touch m3-state-primary min-h-[40px] rounded-full bg-primary px-5 text-label-large font-medium text-on-primary disabled:bg-on-surface/12 disabled:text-on-surface/38"
          >
            {t('common.save')}
          </button>
          {idleSavedHint && (
            <span className="text-label-medium font-medium text-success">{idleSavedHint}</span>
          )}
        </div>
        {idleError && <div className="mt-1.5 text-body-small text-error">{idleError}</div>}
      </section>

      <section className="py-4">
        <div className="mb-1 text-title-small font-medium text-on-surface">
          {t('settings.autoCompactTitle')}
        </div>
        <div className="mb-3 text-body-small leading-relaxed text-on-surface-variant">
          {t('settings.autoCompactHint')}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            inputMode="text"
            value={compactDraft}
            placeholder={t('settings.autoCompactPlaceholder')}
            onChange={(e) => setCompactDraft(e.target.value)}
            aria-label={t('settings.autoCompactTitle')}
            className="min-h-[44px] w-40 rounded-xl border border-outline-variant bg-surface-container-lowest px-3 py-2 font-mono text-body-medium text-on-surface placeholder:text-on-surface-variant focus:border-outline focus:shadow-level-1 focus:outline-none"
          />
          <button
            type="button"
            disabled={savingCompact}
            onClick={() => void saveAutoCompact()}
            className="m3-touch m3-state-primary min-h-[40px] rounded-full bg-primary px-5 text-label-large font-medium text-on-primary disabled:bg-on-surface/12 disabled:text-on-surface/38"
          >
            {t('common.save')}
          </button>
          {compactSavedHint && (
            <span className="text-label-medium font-medium text-success">{compactSavedHint}</span>
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {AUTO_COMPACT_PRESETS.map((preset) => (
            <button
              key={preset || 'default'}
              type="button"
              disabled={savingCompact}
              onClick={() => void saveAutoCompact(preset)}
              className={`m3-touch-y m3-state-surface inline-flex min-h-[28px] items-center rounded-full px-2.5 text-label-medium font-medium ${
                compactDraft.trim() === preset
                  ? 'bg-secondary-container text-on-secondary-container'
                  : 'bg-surface-container text-on-surface-variant'
              }`}
            >
              {preset === '' ? t('settings.autoCompactDefault') : preset}
            </button>
          ))}
        </div>
        {compactError && <div className="mt-1.5 text-body-small text-error">{compactError}</div>}
      </section>

      <section className="py-4">
        <div className="mb-1 flex items-center gap-2 text-title-small font-medium text-on-surface">
          <FileText className="h-4 w-4 text-primary" />
          {t('settings.globalPromptTitle')}
        </div>
        <div className="mb-3 text-body-small leading-relaxed text-on-surface-variant">
          {t('settings.globalPromptHint')}
        </div>
        {globalPrompt && !globalPrompt.exists && (
          <div className="mb-2 text-body-small text-on-surface-variant">
            {t('settings.globalPromptMissing')}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={promptLoading}
            onClick={async () => {
              if (!globalPrompt) await loadGlobalPrompt();
              setPromptOpen(true);
            }}
            className="m3-touch m3-state-surface inline-flex min-h-[40px] items-center gap-2 rounded-full bg-surface-container px-4 text-label-large font-medium text-primary disabled:opacity-50"
          >
            <FileText className="h-4 w-4" />
            {globalPrompt && !globalPrompt.exists
              ? t('settings.globalPromptCreate')
              : t('settings.globalPromptOpen')}
          </button>
          {globalPrompt?.path && (
            <span className="truncate font-mono text-label-small text-on-surface-variant">
              {globalPrompt.path}
            </span>
          )}
        </div>
        {promptError && <div className="mt-1.5 text-body-small text-error">{promptError}</div>}

        <dialog
          ref={promptDialogRef}
          {...({ closedby: 'any' } as Record<string, unknown>)}
          onCancel={(e) => {
            e.preventDefault();
            setPromptOpen(false);
          }}
          onClick={(e) => {
            if (e.target === promptDialogRef.current) setPromptOpen(false);
          }}
          className="safe-top safe-bottom m-auto h-[100dvh] max-h-[100dvh] w-screen max-w-none overflow-hidden rounded-none border-0 bg-surface-container-low p-0 text-on-surface shadow-level-3 backdrop:bg-scrim/45 sm:h-[85vh] sm:max-h-[85vh] sm:w-[min(92vw,56rem)] sm:rounded-3xl sm:border sm:border-outline-variant/60"
        >
          {promptOpen && globalPrompt && (
            <div className="flex h-full flex-col p-4">
              <FileViewer
                relativePath={globalPrompt.path || '~/.gemini/config/GEMINI.md'}
                size={globalPrompt.size}
                hash={globalPrompt.hash || undefined}
                editable={true}
                content={globalPrompt.content}
                renderPreview={(text) => (
                  <MarkdownRenderer content={text} className="markdown-compact" />
                )}
                onSave={async (content, baseHash) => {
                  const next = await api.saveGlobalPrompt(content, baseHash || undefined);
                  setGlobalPrompt(next);
                }}
                onBack={() => setPromptOpen(false)}
                onReload={loadGlobalPrompt}
                backLabel={t('settings.globalPromptBack')}
              />
            </div>
          )}
        </dialog>
      </section>

      <section className="py-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="text-title-small font-medium text-on-surface">
            {t('settings.healthTitle')}
          </span>
          <button
            type="button"
            onClick={() => void refreshHealth()}
            className="m3-touch-y m3-state-surface inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-surface-container px-3.5 text-label-medium font-medium text-primary"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('settings.redetect')}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-y-2.5 text-body-medium">
          <div className="text-on-surface-variant">{t('settings.wsStatus')}</div>
          <div className="text-right font-mono text-on-surface">{wsStatusText(t, wsStatus)}</div>
          <div className="text-on-surface-variant">{t('settings.agentServer')}</div>
          <div className="text-right font-medium text-on-surface">
            {health?.agentInfo
              ? `${health.agentInfo.name} v${health.agentInfo.version}`
              : t('settings.unknown')}
          </div>
          <div className="text-on-surface-variant">{t('settings.protocolVersion')}</div>
          <div className="text-right font-mono text-on-surface">
            {health?.protocolVersion ?? '-'}
          </div>
          <div className="text-on-surface-variant">{t('settings.authHealth')}</div>
          <div
            className={`text-right font-medium ${
              health?.authHealthy ? 'text-success' : 'text-warning'
            }`}
          >
            {health?.authHealthy ? t('settings.authHealthy') : t('settings.authUnhealthy')}
          </div>
          <div className="text-on-surface-variant">{t('settings.activeWorkers')}</div>
          <div className="text-right font-mono text-on-surface">
            {health?.activeSessionCount ?? 0}
          </div>
        </div>
      </section>

      {health?.agentCapabilities && (
        <section className="py-4 last:pb-0">
          <div className="mb-2 text-title-small font-medium text-on-surface">
            {t('settings.capabilities')}
          </div>
          <ScrollablePre
            label={t('md.codeBlockRegion', { lang: 'json' })}
            className="max-h-48 overflow-auto rounded-xl border border-outline-variant bg-surface-container-lowest p-3 font-mono text-body-small text-on-surface-variant"
          >
            {JSON.stringify(health.agentCapabilities, null, 2)}
          </ScrollablePre>
        </section>
      )}
    </>
  );
}
