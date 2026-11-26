import { BookOpen, Languages, Monitor, Moon, Palette, Sun, type LucideIcon } from 'lucide-react';
import { LOCALES, useT, type MessageKey } from '../../i18n';
import { useAppStore } from '../../stores/appStore';
import type { ReadingWidth, ThemeMode } from '../../theme';
import { SoundSettingsSection } from './SoundSettingsSection';

const THEME_OPTIONS: Array<{ value: ThemeMode; label: MessageKey; icon: LucideIcon }> = [
  { value: 'light', label: 'settings.themeLight', icon: Sun },
  { value: 'dark', label: 'settings.themeDark', icon: Moon },
  { value: 'system', label: 'settings.themeSystem', icon: Monitor },
];

const WIDTH_OPTIONS: Array<{ id: ReadingWidth; label: MessageKey }> = [
  { id: 'narrow', label: 'settings.readingWidthNarrow' },
  { id: 'default', label: 'settings.readingWidthDefault' },
  { id: 'wide', label: 'settings.readingWidthWide' },
  { id: 'full', label: 'settings.readingWidthFull' },
];

/** The general branch: appearance, language, reading width and sound alerts. */
export function SettingsGeneralSection() {
  const t = useT();
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const readingWidth = useAppStore((s) => s.readingWidth);
  const setReadingWidth = useAppStore((s) => s.setReadingWidth);

  return (
    <>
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
          {WIDTH_OPTIONS.map((option) => {
            const selected = readingWidth === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => setReadingWidth(option.id)}
                aria-pressed={selected}
                className={`flex min-h-[34px] items-center justify-center rounded-md px-2 text-[0.6875rem] transition-colors ${
                  selected ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:bg-veil hover:text-ink'
                }`}
              >
                {t(option.label)}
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
    </>
  );
}
