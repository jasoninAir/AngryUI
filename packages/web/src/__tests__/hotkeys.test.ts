import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HOTKEY_BINDINGS,
  formatHotkey,
  isApplePlatform,
  matchHotkey,
  type HotkeyEventLike,
} from '../lib/hotkeys';

function press(key: string, mods: Partial<HotkeyEventLike> = {}): HotkeyEventLike {
  return {
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...mods,
  };
}

describe('matchHotkey', () => {
  it('maps every binding to a distinct action', () => {
    const ids = HOTKEY_BINDINGS.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('matches the drawer, settings and picker shortcuts', () => {
    expect(matchHotkey(press('b', { metaKey: true }))).toBe('sidebar.pin');
    expect(matchHotkey(press('i', { ctrlKey: true }))).toBe('inspector.pin');
    expect(matchHotkey(press(',', { metaKey: true }))).toBe('settings.open');
    expect(matchHotkey(press('M', { metaKey: true, shiftKey: true }))).toBe('config.model');
    expect(matchHotkey(press('E', { ctrlKey: true, shiftKey: true }))).toBe('config.thought');
    expect(matchHotkey(press('D', { metaKey: true, shiftKey: true }))).toBe('config.mode');
    expect(matchHotkey(press('L', { metaKey: true, shiftKey: true }))).toBe('quota.refresh');
    expect(matchHotkey(press('H', { metaKey: true, shiftKey: true }))).toBe('settings.shortcuts');
  });

  it('ignores a key press without a modifier', () => {
    expect(matchHotkey(press('b'))).toBeNull();
    expect(matchHotkey(press('m', { shiftKey: true }))).toBeNull();
  });

  it('ignores the wrong modifier combination', () => {
    // The picker shortcuts need Shift; a bare letter is nothing.
    expect(matchHotkey(press('m', { metaKey: true }))).toBeNull();
    // The drawer shortcuts need no Shift.
    expect(matchHotkey(press('b', { metaKey: true, shiftKey: true }))).toBeNull();
    // Alt is never part of a binding.
    expect(matchHotkey(press('b', { metaKey: true, altKey: true }))).toBeNull();
  });

  it('ignores keys that are not bound', () => {
    expect(matchHotkey(press('k', { metaKey: true }))).toBeNull();
    expect(matchHotkey(press('1', { metaKey: true }))).toBeNull();
  });
});

describe('formatHotkey', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubPlatform(platform: string, userAgent: string): void {
    vi.stubGlobal('navigator', { platform, userAgent });
  }

  it('shows Ctrl on Windows', () => {
    stubPlatform('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0');
    expect(isApplePlatform()).toBe(false);
    const plain = HOTKEY_BINDINGS.find((binding) => binding.id === 'sidebar.pin')!;
    expect(formatHotkey(plain)).toBe('Ctrl+B');
  });

  it('shows the Command glyph on macOS', () => {
    stubPlatform('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
    expect(isApplePlatform()).toBe(true);
    const plain = HOTKEY_BINDINGS.find((binding) => binding.id === 'sidebar.pin')!;
    expect(formatHotkey(plain)).toBe('⌘B');
  });

  it('spells out Shift and Alt on Windows', () => {
    stubPlatform('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0');
    const shifted = HOTKEY_BINDINGS.find((binding) => binding.id === 'config.model')!;
    expect(formatHotkey(shifted)).toBe('Ctrl+Shift+M');
    const comma = HOTKEY_BINDINGS.find((binding) => binding.id === 'settings.open')!;
    expect(formatHotkey(comma)).toBe('Ctrl+,');
  });
});
