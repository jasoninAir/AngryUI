import type { SessionOverviewItem } from '@agy-acp/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const played = vi.hoisted(() => [] as Array<{ cue: string; volume: number }>);

vi.mock('../lib/soundPlayer', () => ({
  playPermissionCue: (volume: number) => played.push({ cue: 'permission', volume }),
  playCompletionCue: (volume: number) => played.push({ cue: 'completion', volume }),
  installAudioUnlock: () => {},
}));

import { useAppStore } from '../stores/appStore';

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

function sendOverview(sessions: SessionOverviewItem[]): void {
  useAppStore.getState().handleWsMessage({ type: 'overview_state', sessions });
}

describe('app store sound cues', () => {
  beforeEach(() => {
    played.length = 0;
    useAppStore.setState({
      activeSessionId: null,
      soundSettings: { enabled: true, permission: true, completion: true, volume: 0.5 },
    });
  });

  it('rings the approval cue when a session starts waiting', () => {
    sendOverview([overview()]);
    sendOverview([overview({ status: 'awaiting_permission' })]);
    expect(played).toEqual([{ cue: 'permission', volume: 0.5 }]);
  });

  it('stays silent on the very first overview', () => {
    sendOverview([overview({ status: 'awaiting_permission' })]);
    expect(played).toEqual([]);
  });

  it('rings the completion cue for a background session', () => {
    sendOverview([overview({ sessionId: 's2' })]);
    sendOverview([
      overview({ sessionId: 's2', status: 'idle', lastCompletedAt: '2026-11-24T10:00:00Z' }),
    ]);
    expect(played).toEqual([{ cue: 'completion', volume: 0.5 }]);
  });

  it('mutes the completion cue of the visible active session', () => {
    useAppStore.setState({ activeSessionId: 's1' });
    sendOverview([overview()]);
    sendOverview([overview({ status: 'idle', lastCompletedAt: '2026-11-24T10:00:00Z' })]);
    expect(played).toEqual([]);
  });

  it('respects the per-cue switches', () => {
    useAppStore.setState({
      soundSettings: { enabled: true, permission: false, completion: true, volume: 0.5 },
    });
    sendOverview([overview()]);
    sendOverview([overview({ status: 'awaiting_permission' })]);
    expect(played).toEqual([]);
  });

  it('respects the master switch', () => {
    useAppStore.setState({
      soundSettings: { enabled: false, permission: true, completion: true, volume: 0.5 },
    });
    sendOverview([overview()]);
    sendOverview([overview({ status: 'awaiting_permission' })]);
    expect(played).toEqual([]);
  });
});
