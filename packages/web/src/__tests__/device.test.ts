import { describe, expect, it } from 'vitest';
import {
  DESKTOP_POINTER_QUERY,
  detectDesktopBrowser,
  getVisibleSettingsTabs,
  resolveSettingsTab,
} from '../lib/device';

function fakeMatchMedia(desktopPointer: boolean) {
  return (query: string) => ({ matches: query === DESKTOP_POINTER_QUERY && desktopPointer }) as MediaQueryList;
}

describe('device browser classification', () => {
  it('treats desktop browsers with a fine hover pointer as desktop', () => {
    expect(
      detectDesktopBrowser({
        matchMedia: fakeMatchMedia(true),
        navigator: {
          userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
          userAgentData: { mobile: false },
        },
      }),
    ).toBe(true);
  });

  it('treats iPhone and Android mobile browsers as mobile', () => {
    expect(
      detectDesktopBrowser({
        matchMedia: fakeMatchMedia(false),
        navigator: {
          userAgent:
            'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        },
      }),
    ).toBe(false);

    expect(
      detectDesktopBrowser({
        matchMedia: fakeMatchMedia(false),
        navigator: {
          userAgent:
            'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
          userAgentData: { mobile: true },
        },
      }),
    ).toBe(false);
  });

  it('treats mobile WebViews that misreport hover/fine pointer as mobile via UA or Client Hints', () => {
    expect(
      detectDesktopBrowser({
        matchMedia: fakeMatchMedia(true),
        navigator: {
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Phone) AppleWebKit/537.36 Mobile Safari/537.36',
        },
      }),
    ).toBe(false);

    expect(
      detectDesktopBrowser({
        matchMedia: fakeMatchMedia(true),
        navigator: {
          userAgent: 'CustomWebView/1.0',
          userAgentData: { mobile: true },
        },
      }),
    ).toBe(false);
  });

  it('treats "Request Desktop Site" mobile browsers and touch-only tablets as mobile', () => {
    expect(
      detectDesktopBrowser({
        matchMedia: fakeMatchMedia(false),
        navigator: {
          userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
        },
      }),
    ).toBe(false);

    // Tablet with attached trackpad/mouse upgrades cleanly to desktop
    expect(
      detectDesktopBrowser({
        matchMedia: fakeMatchMedia(true),
        navigator: {
          userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
        },
      }),
    ).toBe(true);
  });
});

describe('settings visibility and fallback helpers', () => {
  it('shows all three settings tabs on desktop and hides shortcuts on mobile', () => {
    expect(getVisibleSettingsTabs(true)).toEqual(['general', 'agent', 'shortcuts']);
    expect(getVisibleSettingsTabs(false)).toEqual(['general', 'agent']);
  });

  it('maps shortcuts tab to general on mobile while preserving other tabs', () => {
    expect(resolveSettingsTab('shortcuts', true)).toBe('shortcuts');
    expect(resolveSettingsTab('shortcuts', false)).toBe('general');
    expect(resolveSettingsTab('general', false)).toBe('general');
    expect(resolveSettingsTab('agent', false)).toBe('agent');
  });
});
