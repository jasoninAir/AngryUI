import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SOUND_SETTINGS,
  SOUND_SETTINGS_STORAGE_KEY,
  clampVolume,
  readStoredSoundSettings,
  writeStoredSoundSettings,
} from '../lib/soundSettings';

function stubStorage(initial: Record<string, string> = {}) {
  const store: Record<string, string> = { ...initial };
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    },
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sound settings', () => {
  it('falls back to the defaults when nothing is stored', () => {
    stubStorage();
    expect(readStoredSoundSettings()).toEqual(DEFAULT_SOUND_SETTINGS);
  });

  it('round-trips through localStorage', () => {
    stubStorage();
    writeStoredSoundSettings({
      enabled: false,
      permission: false,
      completion: true,
      volume: 0.25,
    });
    expect(readStoredSoundSettings()).toEqual({
      enabled: false,
      permission: false,
      completion: true,
      volume: 0.25,
    });
  });

  it('repairs partially invalid stored payloads field by field', () => {
    stubStorage({
      [SOUND_SETTINGS_STORAGE_KEY]: JSON.stringify({ enabled: 'yes', volume: 4 }),
    });
    const settings = readStoredSoundSettings();
    expect(settings.enabled).toBe(DEFAULT_SOUND_SETTINGS.enabled);
    expect(settings.volume).toBe(1);
    expect(settings.permission).toBe(DEFAULT_SOUND_SETTINGS.permission);
  });

  it('falls back to the defaults when the stored payload is not JSON', () => {
    stubStorage({ [SOUND_SETTINGS_STORAGE_KEY]: 'not json' });
    expect(readStoredSoundSettings()).toEqual(DEFAULT_SOUND_SETTINGS);
  });

  it('clamps the volume into 0..1', () => {
    expect(clampVolume(-1)).toBe(0);
    expect(clampVolume(0.5)).toBe(0.5);
    expect(clampVolume(9)).toBe(1);
    expect(clampVolume(Number.NaN)).toBe(DEFAULT_SOUND_SETTINGS.volume);
  });

  it('never throws when localStorage is unavailable', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('denied');
        },
        setItem: () => {
          throw new Error('denied');
        },
      },
    });
    expect(readStoredSoundSettings()).toEqual(DEFAULT_SOUND_SETTINGS);
    expect(() =>
      writeStoredSoundSettings({ enabled: true, permission: true, completion: true, volume: 1 }),
    ).not.toThrow();
  });
});
