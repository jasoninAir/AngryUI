type OscillatorType = 'sine' | 'square' | 'triangle' | 'sawtooth';

interface ToneSpec {
  type: OscillatorType;
  freq: number;
  /** Offset from the start of the cue, in seconds. */
  at: number;
  /** Duration in seconds. */
  duration: number;
  /** Peak gain of this tone relative to the master gain. */
  peak: number;
}

/** Keeps the cues well below the level of the user's own audio. */
const MASTER_SCALE = 0.3;

/**
 * Approval: a low thud plus three fast rising blips — deliberately urgent,
 * because a tool call is blocked until the user answers.
 */
const PERMISSION_CUE: ToneSpec[] = [
  { type: 'sine', freq: 180, at: 0, duration: 0.12, peak: 0.6 },
  { type: 'square', freq: 880, at: 0.05, duration: 0.07, peak: 0.5 },
  { type: 'square', freq: 1174, at: 0.19, duration: 0.07, peak: 0.5 },
  { type: 'square', freq: 1568, at: 0.33, duration: 0.07, peak: 0.5 },
];

/** Completion: one soft rising pair. */
const COMPLETION_CUE: ToneSpec[] = [
  { type: 'sine', freq: 880, at: 0, duration: 0.1, peak: 0.5 },
  { type: 'sine', freq: 1174, at: 0.1, duration: 0.1, peak: 0.5 },
];

let context: AudioContext | null = null;
let unlockInstalled = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
  if (!Ctor) return null;
  if (!context) {
    try {
      context = new Ctor();
    } catch {
      return null;
    }
  }
  return context;
}

/**
 * Browsers keep a fresh AudioContext suspended until the user interacts with
 * the page. Call this from a user gesture.
 */
export function unlockAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

/** Unlocks the audio context on the first pointer or key press. */
export function installAudioUnlock(): void {
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;
  const handler = () => unlockAudio();
  window.addEventListener('pointerdown', handler, { capture: true });
  window.addEventListener('keydown', handler, { capture: true });
}

function playTones(tones: ToneSpec[], volume: number): void {
  if (!Number.isFinite(volume) || volume <= 0) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  const master = ctx.createGain();
  master.gain.value = Math.min(1, volume) * MASTER_SCALE;
  master.connect(ctx.destination);
  const start = ctx.currentTime + 0.01;
  for (const tone of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = tone.type;
    osc.frequency.setValueAtTime(tone.freq, start + tone.at);
    gain.gain.setValueAtTime(0.0001, start + tone.at);
    gain.gain.exponentialRampToValueAtTime(tone.peak, start + tone.at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.at + tone.duration);
    osc.connect(gain);
    gain.connect(master);
    osc.start(start + tone.at);
    osc.stop(start + tone.at + tone.duration + 0.02);
  }
}

export function playPermissionCue(volume: number): void {
  playTones(PERMISSION_CUE, volume);
}

export function playCompletionCue(volume: number): void {
  playTones(COMPLETION_CUE, volume);
}

/** Test-only: drops the cached AudioContext. */
export function resetSoundPlayer(): void {
  context = null;
  unlockInstalled = false;
}
