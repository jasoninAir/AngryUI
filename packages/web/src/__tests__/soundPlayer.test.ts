import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  playCompletionCue,
  playPermissionCue,
  resetSoundPlayer,
  unlockAudio,
} from '../lib/soundPlayer';

class FakeParam {
  value = 0;
  setValueAtTime(value: number) {
    this.value = value;
    return this;
  }
  exponentialRampToValueAtTime(value: number) {
    this.value = value;
    return this;
  }
}

class FakeOscillator {
  type = 'sine';
  frequency = new FakeParam();
  connect() {
    return this;
  }
  start() {}
  stop() {}
}

class FakeGain {
  gain = new FakeParam();
  connect() {
    return this;
  }
}

// The module builds its own AudioContext, so the fake records into shared
// module-scope collections instead of an instance the test would have to reach.
let oscillators: FakeOscillator[] = [];
let resumeCalls = 0;
let contextState: 'suspended' | 'running' = 'running';

class FakeAudioContext {
  state = contextState;
  currentTime = 0;
  destination = {};
  createOscillator() {
    const osc = new FakeOscillator();
    oscillators.push(osc);
    return osc;
  }
  createGain() {
    return new FakeGain();
  }
  resume() {
    resumeCalls += 1;
    contextState = 'running';
    this.state = 'running';
    return Promise.resolve();
  }
}

beforeEach(() => {
  resetSoundPlayer();
  oscillators = [];
  resumeCalls = 0;
  contextState = 'running';
  vi.stubGlobal('window', { AudioContext: FakeAudioContext });
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSoundPlayer();
});

describe('soundPlayer', () => {
  it('plays a low pulse plus three urgent blips for the approval cue', () => {
    playPermissionCue(0.6);
    expect(oscillators.length).toBe(4);
  });

  it('plays a single soft tone pair for the completion cue', () => {
    playCompletionCue(0.6);
    expect(oscillators.length).toBe(2);
  });

  it('plays nothing at zero volume', () => {
    playPermissionCue(0);
    playCompletionCue(0);
    expect(oscillators.length).toBe(0);
  });

  it('resumes a suspended context before playing', () => {
    contextState = 'suspended';
    playCompletionCue(0.6);
    expect(resumeCalls).toBeGreaterThan(0);
  });

  it('resumes the context on an explicit unlock', () => {
    contextState = 'suspended';
    unlockAudio();
    expect(resumeCalls).toBe(1);
  });

  it('stays silent when WebAudio is unavailable', () => {
    vi.stubGlobal('window', {});
    expect(() => playPermissionCue(0.6)).not.toThrow();
  });
});
