import type { SettingsTab } from '../stores/appStore';
import { useMediaQuery } from './useMediaQuery';

export const DESKTOP_POINTER_QUERY = '(hover: hover) and (pointer: fine)';

const MOBILE_UA_PATTERN =
  /Android.*Mobile|iPhone|iPod|webOS|BlackBerry|IEMobile|Opera Mini|Windows Phone|HarmonyOS/i;

export interface NavigatorLike {
  userAgent?: string;
  userAgentData?: { mobile?: boolean };
}

/**
 * Checks UA Client Hints and common phone UA tokens so mobile WebViews that
 * inaccurately advertise `hover: hover` still resolve as mobile browsers.
 */
export function isMobileUserAgent(nav?: NavigatorLike): boolean {
  const source =
    nav ?? (typeof navigator !== 'undefined' ? (navigator as NavigatorLike) : undefined);
  if (!source) return false;
  if (source.userAgentData?.mobile === true) return true;
  return typeof source.userAgent === 'string' && MOBILE_UA_PATTERN.test(source.userAgent);
}

/**
 * Evaluates whether the current environment is a desktop browser: requires a
 * hover-capable fine pointer (mouse/trackpad) and not a mobile phone UA.
 */
export function detectDesktopBrowser(env?: {
  matchMedia?: typeof window.matchMedia;
  navigator?: NavigatorLike;
}): boolean {
  if (isMobileUserAgent(env?.navigator)) {
    return false;
  }
  const mm =
    env?.matchMedia ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia.bind(window)
      : undefined);
  if (typeof mm === 'function') {
    return mm(DESKTOP_POINTER_QUERY).matches;
  }
  return true;
}

/**
 * Returns the active settings tab adjusted for device class; mobile browsers
 * fall back to `general` if `shortcuts` was previously selected.
 */
export function resolveSettingsTab(tab: SettingsTab, isDesktop: boolean): SettingsTab {
  return !isDesktop && tab === 'shortcuts' ? 'general' : tab;
}

/** Lists settings tabs visible for the detected browser class. */
export function getVisibleSettingsTabs(isDesktop: boolean): SettingsTab[] {
  return isDesktop ? ['general', 'agent', 'shortcuts'] : ['general', 'agent'];
}

/** Reactive desktop-vs-mobile detector using pointer media queries and UA hints. */
export function useIsDesktopBrowser(): boolean {
  const hasDesktopPointer = useMediaQuery(DESKTOP_POINTER_QUERY);
  return hasDesktopPointer && !isMobileUserAgent();
}
