export interface SoundSettings {
  /** Master switch for every cue. */
  enabled: boolean;
  /** Cue for "a tool call is waiting for approval". */
  permission: boolean;
  /** Cue for "a turn finished". */
  completion: boolean;
  /** Master gain, 0..1. */
  volume: number;
}

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  enabled: true,
  permission: true,
  completion: true,
  volume: 0.6,
};

export const SOUND_SETTINGS_STORAGE_KEY = 'agy_acp_sounds';

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SOUND_SETTINGS.volume;
  return Math.min(1, Math.max(0, value));
}

function readRaw(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(SOUND_SETTINGS_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function readStoredSoundSettings(): SoundSettings {
  const raw = readRaw();
  if (!raw) return { ...DEFAULT_SOUND_SETTINGS };
  try {
    const parsed = JSON.parse(raw) as Partial<SoundSettings>;
    return {
      enabled:
        typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_SOUND_SETTINGS.enabled,
      permission:
        typeof parsed.permission === 'boolean'
          ? parsed.permission
          : DEFAULT_SOUND_SETTINGS.permission,
      completion:
        typeof parsed.completion === 'boolean'
          ? parsed.completion
          : DEFAULT_SOUND_SETTINGS.completion,
      volume:
        typeof parsed.volume === 'number'
          ? clampVolume(parsed.volume)
          : DEFAULT_SOUND_SETTINGS.volume,
    };
  } catch {
    return { ...DEFAULT_SOUND_SETTINGS };
  }
}

export function writeStoredSoundSettings(settings: SoundSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      SOUND_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        enabled: settings.enabled,
        permission: settings.permission,
        completion: settings.completion,
        volume: clampVolume(settings.volume),
      }),
    );
  } catch {
    // Ignore storage error
  }
}
