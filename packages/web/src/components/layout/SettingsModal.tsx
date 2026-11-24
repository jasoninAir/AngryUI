import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Languages,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Server,
  ShieldOff,
  Sun,
  X,
  type LucideIcon,
} from 'lucide-react';
import { LOCALES, useT, type MessageKey } from '../../i18n';
import { useModalDialog } from '../../lib/useModalDialog';
import { ScrollablePre } from '../markdown/ScrollablePre';
import { api } from '../../services/api';
import { useAppStore } from '../../stores/appStore';
import type { ReadingWidth, ThemeMode } from '../../theme';
import { SoundSettingsSection } from './SoundSettingsSection';

const THEME_OPTIONS: Array<{ value: ThemeMode; label: MessageKey; icon: LucideIcon }> = [
  { value: 'light', label: 'settings.themeLight', icon: Sun },
  { value: 'dark', label: 'settings.themeDark', icon: Moon },
  { value: 'system', label: 'settings.themeSystem', icon: Monitor },
];

export function SettingsModal() {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const readingWidth = useAppStore((s) => s.readingWidth);
  const setReadingWidth = useAppStore((s) => s.setReadingWidth);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const health = useAppStore((s) => s.health);
  const wsStatus = useAppStore((s) => s.wsStatus);
  const refreshHealth = useAppStore((s) => s.refreshHealth);
  const setDangerouslySkipPermissions = useAppStore((s) => s.setDangerouslySkipPermissions);
  const setSessionDefaults = useAppStore((s) => s.setSessionDefaults);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [savedHint, setSavedHint] = useState<string | null>(null);
  const [draftDefaults, setDraftDefaults] = useState<Record<string, string>>(
    () => health?.sessionDefaults ?? {},
  );
  const dialogRef = useModalDialog<HTMLDialogElement>(settingsOpen);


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

  if (!settingsOpen) return null;

  const skipPermissions = health?.dangerouslySkipPermissions ?? true;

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
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        setSettingsOpen(false);
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) setSettingsOpen(false);
      }}
      className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center bg-transparent p-0 sm:items-center"
    >
      <div className="safe-bottom flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-2xl shadow-black/50 sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-accent" />
            <h3 className="text-[0.8125rem] font-medium tracking-tight text-ink">{t('settings.healthTitle')}</h3>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-veil hover:text-ink"
            aria-label={t('settings.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto p-4 text-xs">
          <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
            <div className="mb-2 flex items-center gap-1.5 text-ink">
              <Palette className="h-3.5 w-3.5 text-accent" />
              {t('settings.appearance')}
            </div>
            <div className="mb-2 text-[0.6875rem] leading-relaxed text-ink-3">
              {t('settings.themeHint')}
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-veil p-1">
              {THEME_OPTIONS.map((themeOption) => {
                const selected = theme === themeOption.value;
                return (
                  <button
                    key={themeOption.value}
                    type="button"
                    onClick={() => setTheme(themeOption.value)}
                    aria-pressed={selected}
                    className={`flex min-h-[34px] items-center justify-center gap-1 rounded-md px-2 text-[0.6875rem] transition-colors ${
                      selected
                        ? 'bg-surface text-ink shadow-sm'
                        : 'text-ink-2 hover:bg-veil hover:text-ink'
                    }`}
                  >
                    <themeOption.icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{t(themeOption.label)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
            <div className="mb-2 flex items-center gap-1.5 text-ink">
              <BookOpen className="h-3.5 w-3.5 text-accent" />
              {t('settings.readingWidth')}
            </div>
            <div className="mb-2 text-[0.6875rem] leading-relaxed text-ink-3">
              {t('settings.readingWidthHint')}
            </div>
            <div className="grid grid-cols-4 gap-1 rounded-lg bg-veil p-1">
              {(
                [
                  { id: 'narrow', label: t('settings.readingWidthNarrow') },
                  { id: 'default', label: t('settings.readingWidthDefault') },
                  { id: 'wide', label: t('settings.readingWidthWide') },
                  { id: 'full', label: t('settings.readingWidthFull') },
                ] as const
              ).map((option) => {
                const selected = readingWidth === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setReadingWidth(option.id)}
                    aria-pressed={selected}
                    className={`flex min-h-[34px] items-center justify-center rounded-md px-2 text-[0.6875rem] transition-colors ${
                      selected ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <SoundSettingsSection />

          <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
            <div className="mb-2 flex items-center gap-1.5 text-ink">
              <Languages className="h-3.5 w-3.5 text-accent" />
              {t('settings.language')}
            </div>
            <select
              value={locale}
              onChange={(e) => setLocale(e.target.value as typeof locale)}
              aria-label={t('settings.language')}
              className="w-full rounded-md border border-line bg-surface px-2 py-1.5 text-[0.75rem] text-ink outline-none"
            >
              {LOCALES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.label}
                </option>
              ))}
            </select>
            <div className="mt-1.5 text-[0.6875rem] leading-relaxed text-ink-3">
              {t('settings.languageHint')}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-y-2 rounded-xl border border-line bg-canvas/40 p-3.5">
            <div className="text-ink-3">{t('settings.wsStatus')}</div>
            <div className="text-right font-mono text-ink">{wsStatus}</div>
            <div className="text-ink-3">{t('settings.agentServer')}</div>
            <div className="text-right font-medium text-ink">
              {health?.agentInfo ? `${health.agentInfo.name} v${health.agentInfo.version}` : t('settings.unknown')}
            </div>
            <div className="text-ink-3">{t('settings.protocolVersion')}</div>
            <div className="text-right font-mono text-ink">
              {health?.protocolVersion ?? '-'}
            </div>
            <div className="text-ink-3">{t('settings.authHealth')}</div>
            <div
              className={`text-right font-medium ${
                health?.authHealthy ? 'text-success' : 'text-warning'
              }`}
            >
              {health?.authHealthy ? t('settings.authHealthy') : t('settings.authUnhealthy')}
            </div>
            <div className="text-ink-3">{t('settings.activeWorkers')}</div>
            <div className="text-right font-mono text-ink">
              {health?.activeSessionCount ?? 0}
            </div>
            <div className="text-ink-3">{t('settings.idleTimeout')}</div>
            <div className="text-right font-mono text-ink">
              {t('settings.minutes', { count: health?.configSummary.idleTimeoutMinutes ?? 30 })}
            </div>
          </div>

          <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-ink">
                  <ShieldOff className="h-3.5 w-3.5 text-warning" />
                  {t('settings.skipAll')}
                </div>
                <div className="mt-1 text-[0.6875rem] leading-relaxed text-ink-3">
                  {t('settings.skipAllHint')}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={skipPermissions}
                aria-label={t('settings.skipAll')}
                disabled={saving}
                onClick={() => void toggleSkipPermissions()}
                className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
                  skipPermissions ? 'bg-accent' : 'bg-raised'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
                    skipPermissions ? 'left-[22px]' : 'left-0.5'
                  }`}
                />
              </button>
            </div>
            <div className="mt-2 text-[0.6875rem] text-ink-3">
              {skipPermissions ? t('settings.skipOn') : t('settings.skipOff')}
            </div>
            {error && <div className="mt-1 text-[0.6875rem] text-danger">{error}</div>}
          </div>

          <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
            <div className="mb-2 text-ink">{t('settings.defaultsTitle')}</div>
            <div className="mb-2 text-[0.6875rem] leading-relaxed text-ink-3">
              {t('settings.defaultsHint')}
            </div>
            <div className="space-y-2">
              {catalogOptions.map((option) => (
                <div key={option.id} className="flex items-center justify-between gap-3">
                  <span className="shrink-0 text-[0.6875rem] text-ink-3">
                    {defaultOptionLabel(option.id, option.name)}
                  </span>
                  <select
                    value={draftDefaults[option.id] ?? ''}
                    onChange={(e) =>
                      setDraftDefaults((prev) => ({ ...prev, [option.id]: e.target.value }))
                    }
                    className="min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1.5 text-[0.6875rem] text-ink outline-none"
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
                <div className="text-[0.6875rem] text-ink-3">
                  {t('settings.noCatalog')}
                </div>
              )}
            </div>
            <div className="mt-3 flex items-center justify-end gap-2">
              {savedHint && <span className="text-[0.6875rem] text-success">{savedHint}</span>}
              <button
                type="button"
                disabled={savingDefaults}
                onClick={() => void saveDefaults()}
                className="rounded-md border border-line px-2.5 py-1 text-[0.6875rem] text-ink-2 transition-colors hover:bg-veil hover:text-ink disabled:opacity-50"
              >
                {t('settings.saveDefaults')}
              </button>
            </div>
          </div>

          {health?.agyBinPath && (
            <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
              <div className="mb-1 text-ink-3">{t('settings.agyPath')}</div>
              <div className="break-all font-mono text-[0.6875rem] text-ink-2">
                {health.agyBinPath}
              </div>
            </div>
          )}

          {health?.agentCapabilities && (
            <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
              <div className="mb-1 text-ink-3">{t('settings.capabilities')}</div>
              <ScrollablePre
                label={t('md.codeBlockRegion', { lang: 'json' })}
                className="max-h-48 overflow-auto font-mono text-[0.6875rem] text-ink-2"
              >
                {JSON.stringify(health.agentCapabilities, null, 2)}
              </ScrollablePre>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-line p-3">
          <button
            type="button"
            onClick={() => void refreshHealth()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-medium text-on-accent hover:brightness-110"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('settings.redetect')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
