import type { SessionOverviewItem } from '@agy-acp/shared';
import { describe, expect, it } from 'vitest';
import { collectSoundCues, isCueAudible, nextSoundCue } from '../lib/soundTriggers';

function overview(patch: Partial<SessionOverviewItem> = {}): SessionOverviewItem {
  return {
    sessionId: 's1',
    workspaceId: null,
    title: 'Session',
    status: 'running',
    pendingPermissionCount: 0,
    updatedAt: null,
    isLoaded: true,
    hasCompletedWork: false,
    lastCompletedAt: null,
    ...patch,
  };
}

describe('nextSoundCue', () => {
  it('stays silent on the very first overview', () => {
    expect(nextSoundCue(undefined, overview({ status: 'awaiting_permission' }))).toBeNull();
  });

  it('fires when a session starts waiting for approval', () => {
    expect(nextSoundCue(overview(), overview({ status: 'awaiting_permission' }))).toBe(
      'permission',
    );
  });

  it('stays silent while the session keeps waiting', () => {
    expect(
      nextSoundCue(
        overview({ status: 'awaiting_permission' }),
        overview({ status: 'awaiting_permission' }),
      ),
    ).toBeNull();
  });

  it('fires when a turn completes', () => {
    expect(
      nextSoundCue(
        overview(),
        overview({ status: 'idle', lastCompletedAt: '2026-11-24T10:00:00Z' }),
      ),
    ).toBe('completion');
  });

  it('stays silent when a turn is cancelled', () => {
    expect(nextSoundCue(overview(), overview({ status: 'idle' }))).toBeNull();
  });

  it('prefers the approval cue when both happen at once', () => {
    expect(
      nextSoundCue(
        overview(),
        overview({ status: 'awaiting_permission', lastCompletedAt: '2026-11-24T10:00:00Z' }),
      ),
    ).toBe('permission');
  });
});

describe('isCueAudible', () => {
  it('always plays the approval cue', () => {
    expect(isCueAudible('permission', { isActiveSession: true, pageVisible: true })).toBe(true);
  });

  it('mutes the completion cue only for the visible active session', () => {
    expect(isCueAudible('completion', { isActiveSession: true, pageVisible: true })).toBe(false);
    expect(isCueAudible('completion', { isActiveSession: true, pageVisible: false })).toBe(true);
    expect(isCueAudible('completion', { isActiveSession: false, pageVisible: true })).toBe(true);
  });
});

describe('collectSoundCues', () => {
  it('collects one decision per session', () => {
    const decisions = collectSoundCues(
      { s1: overview(), s2: overview({ sessionId: 's2' }) },
      [
        overview({ sessionId: 's1', status: 'awaiting_permission' }),
        overview({ sessionId: 's2', status: 'idle', lastCompletedAt: '2026-11-24T10:00:00Z' }),
      ],
      { activeSessionId: 's1', pageVisible: false },
    );
    expect(decisions).toEqual([
      { sessionId: 's1', cue: 'permission' },
      { sessionId: 's2', cue: 'completion' },
    ]);
  });

  it('stays silent for a session seen for the first time', () => {
    const decisions = collectSoundCues(
      {},
      [overview({ sessionId: 's9', status: 'awaiting_permission' })],
      { activeSessionId: null, pageVisible: true },
    );
    expect(decisions).toEqual([]);
  });

  it('drops the completion cue of the visible active session', () => {
    const decisions = collectSoundCues(
      { s1: overview() },
      [overview({ sessionId: 's1', status: 'idle', lastCompletedAt: '2026-11-24T10:00:00Z' })],
      { activeSessionId: 's1', pageVisible: true },
    );
    expect(decisions).toEqual([]);
  });
});
