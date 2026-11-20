import { afterEach, describe, expect, it, vi } from 'vitest';
import { isThemeMode, resolveTheme } from '../theme';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('theme', () => {
  it('only accepts the three supported modes', () => {
    expect(isThemeMode('light')).toBe(true);
    expect(isThemeMode('dark')).toBe(true);
    expect(isThemeMode('system')).toBe(true);
    expect(isThemeMode('sepia')).toBe(false);
  });

  it('resolves explicit modes directly', () => {
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
  });

  it('follows the OS preference in system mode', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    expect(resolveTheme('system')).toBe('light');
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    expect(resolveTheme('system')).toBe('dark');
  });
});
