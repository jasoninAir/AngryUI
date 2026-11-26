/**
 * Desktop-only keyboard shortcuts.
 *
 * The table lives in its own file so that re-binding a shortcut is a
 * one-line change: nothing else in the app knows the concrete keys.
 */

import type { MessageKey } from '../i18n/locales/en';

export type HotkeyId =
  | 'sidebar.pin'
  | 'inspector.pin'
  | 'settings.open'
  | 'settings.shortcuts'
  | 'config.model'
  | 'config.thought'
  | 'config.mode'
  | 'quota.refresh';

export interface HotkeyBinding {
  id: HotkeyId;
  /** KeyboardEvent.key, lower-cased. */
  key: string;
  shift?: boolean;
  alt?: boolean;
  /** The description shown in the settings shortcut list. */
  label: MessageKey;
}

/**
 * Mod is Cmd on macOS and Ctrl everywhere else; both are accepted so a
 * Windows keyboard works on a Mac and vice versa.
 *
 * Windows Chrome already claims Ctrl+Shift+M (profile switcher), Ctrl+Shift+D
 * (bookmark all tabs) and Ctrl+Shift+H (home page); the letters here are free
 * on macOS.
 */
export const HOTKEY_BINDINGS: HotkeyBinding[] = [
  { id: 'sidebar.pin', key: 'b', label: 'settings.shortcutSidebar' },
  { id: 'inspector.pin', key: 'i', label: 'settings.shortcutInspector' },
  { id: 'settings.open', key: ',', label: 'settings.shortcutSettings' },
  { id: 'config.model', key: 'm', shift: true, label: 'settings.shortcutModel' },
  { id: 'config.thought', key: 'e', shift: true, label: 'settings.shortcutThought' },
  { id: 'config.mode', key: 'd', shift: true, label: 'settings.shortcutMode' },
  { id: 'quota.refresh', key: 'l', shift: true, label: 'settings.shortcutQuota' },
  { id: 'settings.shortcuts', key: 'h', shift: true, label: 'settings.shortcutHelp' },
];

export interface HotkeyEventLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

function hasMod(event: HotkeyEventLike): boolean {
  return event.metaKey || event.ctrlKey;
}

/** Returns the action a key press maps to, or null when it maps to nothing. */
export function matchHotkey(event: HotkeyEventLike): HotkeyId | null {
  if (!hasMod(event)) return null;
  const key = event.key.toLowerCase();
  for (const binding of HOTKEY_BINDINGS) {
    if (key !== binding.key) continue;
    if (Boolean(binding.shift) !== event.shiftKey) continue;
    if (Boolean(binding.alt) !== event.altKey) continue;
    return binding.id;
  }
  return null;
}

/** True on macOS and iPadOS, where the shortcut glyphs are the native ones. */
export function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPad|iPhone|iPod/.test(navigator.platform || navigator.userAgent);
}

/** The key as it should be printed for the current platform. */
export function formatHotkey(binding: HotkeyBinding): string {
  const apple = isApplePlatform();
  const parts = [apple ? '⌘' : 'Ctrl'];
  if (binding.shift) parts.push(apple ? '⇧' : 'Shift');
  if (binding.alt) parts.push(apple ? '⌥' : 'Alt');
  parts.push(binding.key.toUpperCase());
  return apple ? parts.join('') : parts.join('+');
}
