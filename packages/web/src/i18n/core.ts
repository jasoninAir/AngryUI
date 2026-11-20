import type { MessageKey, TranslateVars } from './locales/en';
import { en } from './locales/en';
import { zhCN } from './locales/zh-CN';
import { zhTW } from './locales/zh-TW';
import { es } from './locales/es';
import { ja } from './locales/ja';
import { fr } from './locales/fr';

export type { MessageKey, TranslateVars } from './locales/en';

export type Locale = 'en' | 'zh-CN' | 'zh-TW' | 'es' | 'ja' | 'fr';

export const DEFAULT_LOCALE: Locale = 'en';
export const LOCALE_STORAGE_KEY = 'agy_acp_locale';

/** Selector options; labels are shown in their own language. */
export const LOCALES: ReadonlyArray<{ code: Locale; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'es', label: 'Español' },
  { code: 'ja', label: '日本語' },
  { code: 'fr', label: 'Français' },
];

const dictionaries: Record<Locale, Partial<Record<MessageKey, string>>> = {
  en,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  es,
  ja,
  fr,
};

export function isLocale(value: unknown): value is Locale {
  return LOCALES.some((item) => item.code === value);
}

/** Maps a BCP 47 tag onto a supported locale, or null when there is no match. */
export function normalizeLocale(input: string | null | undefined): Locale | null {
  if (!input) return null;
  const tag = input.toLowerCase();
  if (tag.startsWith('zh')) {
    if (tag.includes('hant') || tag.includes('tw') || tag.includes('hk') || tag.includes('mo')) {
      return 'zh-TW';
    }
    return 'zh-CN';
  }
  if (tag.startsWith('es')) return 'es';
  if (tag.startsWith('ja')) return 'ja';
  if (tag.startsWith('fr')) return 'fr';
  if (tag.startsWith('en')) return 'en';
  return null;
}

function readStoredLocale(): Locale | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(raw) ? raw : null;
  } catch {
    return null;
  }
}

function detectBrowserLocale(): Locale | null {
  if (typeof navigator === 'undefined') return null;
  const candidates = [navigator.language, ...(navigator.languages ?? [])];
  for (const candidate of candidates) {
    const matched = normalizeLocale(candidate);
    if (matched) return matched;
  }
  return null;
}

export function resolveInitialLocale(): Locale {
  return readStoredLocale() ?? detectBrowserLocale() ?? DEFAULT_LOCALE;
}

let currentLocale: Locale = resolveInitialLocale();

export function getCurrentLocale(): Locale {
  return currentLocale;
}

export function setCurrentLocale(locale: Locale): void {
  currentLocale = locale;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

function interpolate(template: string, vars?: TranslateVars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

export function translate(locale: Locale, key: MessageKey, vars?: TranslateVars): string {
  const dict = dictionaries[locale] ?? en;
  const singularKey = vars?.count === 1 ? (`${key}_one` as MessageKey) : key;
  const template = dict[singularKey] ?? dict[key] ?? en[singularKey] ?? en[key] ?? key;
  return interpolate(template, vars);
}

/** Non-reactive translator for stores/services; components should use useT(). */
export function t(key: MessageKey, vars?: TranslateVars): string {
  return translate(currentLocale, key, vars);
}
