import { BookOpen, Languages, Monitor, Moon, Palette, Sun, type LucideIcon } from 'lucide-react';
import { LOCALES, useT, type MessageKey } from '../../i18n';
import { useIsDesktopBrowser } from '../../lib/device';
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
  const isDesktop = useIsDesktopBrowser();

  return (
    <>
      <section className="py-4 first:pt-0">
        <div className="mb-1 flex items-center gap-2 text-title-small font-medium text-on-surface">
          <Palette className="h-4 w-4 text-primary" />
          {t('settings.appearance')}
        </div>
        <div className="mb-3 text-body-small leading-relaxed text-on-surface-variant">
          {t('settings.themeHint')}
        </div>
        <div className="grid w-full grid-cols-3 gap-1 rounded-full bg-segment-track p-1">
          {THEME_OPTIONS.map((themeOption) => {
            const selected = theme === themeOption.value;
            return (
              <button
                key={themeOption.value}
                type="button"
                onClick={() => setTheme(themeOption.value)}
                aria-pressed={selected}
                className={`m3-touch-y flex min-h-[36px] items-center justify-center gap-1.5 rounded-full px-2 text-label-large font-medium transition-all ${
                  selected
                    ? 'bg-segment-active text-on-surface shadow-level-1'
                    : 'm3-state-surface text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <themeOption.icon className="h-4 w-4 shrink-0" />
                <span>{t(themeOption.label)}</span>
              </button>
            );
          })}
        </div>
      </section>

      {isDesktop && (
        <section className="py-4">
          <div className="mb-1 flex items-center gap-2 text-title-small font-medium text-on-surface">
            <BookOpen className="h-4 w-4 text-primary" />
            {t('settings.readingWidth')}
          </div>
          <div className="mb-3 text-body-small leading-relaxed text-on-surface-variant">
            {t('settings.readingWidthHint')}
          </div>
          <div className="grid w-full grid-cols-4 gap-1 rounded-full bg-segment-track p-1">
            {WIDTH_OPTIONS.map((option) => {
              const selected = readingWidth === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setReadingWidth(option.id)}
                  aria-pressed={selected}
                  className={`m3-touch-y flex min-h-[36px] min-w-0 items-center justify-center rounded-full px-1.5 text-label-medium font-medium transition-all sm:text-label-large ${
                    selected
                      ? 'bg-segment-active text-on-surface shadow-level-1'
                      : 'm3-state-surface text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <span className="truncate">{t(option.label)}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <SoundSettingsSection />

      <section className="py-4 last:pb-0">
        <div className="mb-2 flex items-center gap-2 text-title-small font-medium text-on-surface">
          <Languages className="h-4 w-4 text-primary" />
          {t('settings.language')}
        </div>
        <select
          value={locale}
          onChange={(e) => setLocale(e.target.value as typeof locale)}
          aria-label={t('settings.language')}
          className="min-h-[44px] w-full rounded-xl border border-outline-variant bg-surface-container-lowest px-3 py-2 text-body-medium text-on-surface transition-shadow focus:border-outline focus:shadow-level-1 focus:outline-none"
        >
          {LOCALES.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label}
            </option>
          ))}
        </select>
        <div className="mt-2 text-body-small leading-relaxed text-on-surface-variant">
          {t('settings.languageHint')}
        </div>
      </section>
    </>
  );
}
