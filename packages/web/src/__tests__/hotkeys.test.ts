import { describe, expect, it } from 'vitest';
import { HOTKEY_BINDINGS, matchHotkey, type HotkeyEventLike } from '../lib/hotkeys';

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
