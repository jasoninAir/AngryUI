export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'agy_acp_theme';

const META_THEME_COLOR: Record<ResolvedTheme, string> = {
  dark: '#0D0D11',
  light: '#FFFFFF',
};

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function readStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeMode(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function writeStoredTheme(mode: ThemeMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage error
  }
}

export function prefersLight(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: light)').matches;
}

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'system') return prefersLight() ? 'light' : 'dark';
  return mode;
}

/** Applies the resolved theme to <html> and keeps the browser chrome in sync. */
export function applyTheme(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveTheme(mode);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('light', resolved === 'light');
    root.style.colorScheme = resolved;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', META_THEME_COLOR[resolved]);
  }
  return resolved;
}

/** Calls back whenever the OS colour scheme changes (used by the "system" mode). */
export function watchSystemTheme(onChange: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const media = window.matchMedia('(prefers-color-scheme: light)');
  const handler = () => onChange();
  media.addEventListener('change', handler);
  return () => media.removeEventListener('change', handler);
}

/**
 * Reading measure. Optimal readability falls around 45–75 characters per line;
 * at the 16px body size that is roughly 22.5–37.5em, so the presets below land
 * around 56 / 68 / 84 characters.
 *
 * Every preset is an absolute width, never a share of the window: the measure
 * follows the character count, so the number of characters per line stays the
 * same whatever the screen does. `full` is the widest of them at 50em — it
 * steps past that range on purpose, for scanning long logs and diffs.
 */
export type ReadingWidth = 'narrow' | 'default' | 'wide' | 'full';

export const READING_WIDTH_MEASURE: Record<ReadingWidth, string> = {
  narrow: '28em',
  default: '34em',
  wide: '42em',
  full: '50em',
};

const READING_WIDTH_STORAGE_KEY = 'agy_acp_reading_width';

export function isReadingWidth(value: unknown): value is ReadingWidth {
  return value === 'narrow' || value === 'default' || value === 'wide' || value === 'full';
}

export function readStoredReadingWidth(): ReadingWidth {
  if (typeof window === 'undefined') return 'default';
  try {
    const raw = window.localStorage.getItem(READING_WIDTH_STORAGE_KEY);
    return isReadingWidth(raw) ? raw : 'default';
  } catch {
    return 'default';
  }
}

export function writeStoredReadingWidth(width: ReadingWidth): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(READING_WIDTH_STORAGE_KEY, width);
  } catch {
    // Ignore storage error
  }
}

/** Publishes the measure as a CSS variable so the layout follows it. */
export function applyReadingWidth(width: ReadingWidth): void {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty(
    '--reading-measure',
    READING_WIDTH_MEASURE[width],
  );
}
