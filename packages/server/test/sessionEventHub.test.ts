import type { ServerWsMessage } from '@agy-acp/shared';
import { describe, expect, it, vi } from 'vitest';
import { SessionEventHub, type WsClientSink } from '../src/hub/sessionEventHub.js';

function createMemorySink(): { sink: WsClientSink; messages: ServerWsMessage[] } {
  const messages: ServerWsMessage[] = [];
  return {
    sink: {
      send(msg) {
        messages.push(msg);
      },
    },
    messages,
  };
}

describe('SessionEventHub', () => {
  it('assigns monotonic seq, streams interleaved blocks, and updates overview state', () => {
    const onAwaitingPermission = vi.fn();
    const onTurnCompleted = vi.fn();
    const hub = new SessionEventHub({
      ringBufferCapacity: 50,
      hooks: { onAwaitingPermission, onTurnCompleted },
    });

    const overviewClient = createMemorySink();
    hub.subscribeOverview(overviewClient.sink);

    hub.ensureSession({ sessionId: 's1', workspaceId: 'w1', cwd: '/repo' });
    hub.publish('s1', {
      type: 'user_message',
      messageId: 'u1',
      text: 'Inspect project',
      timestamp: '2026-11-19T10:00:00Z',
    });
    hub.publish('s1', { type: 'status_changed', status: 'running' });
    hub.publish('s1', { type: 'thought_delta', delta: 'Thinking...' });
    hub.publish('s1', { type: 'text_delta', delta: 'Hello ' });
    hub.publish('s1', {
      type: 'tool_call',
      toolCallId: 'tc1',
      title: 'Run tests',
      status: 'in_progress',
    });
    hub.publish('s1', {
      type: 'permission_request',
      permission: {
        requestId: 'req-1',
        sessionId: 's1',
        toolCall: { toolCallId: 'tc1', title: 'Run tests' },
        options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }],
        createdAt: '2026-11-19T10:00:01Z',
      },
    });

    expect(onAwaitingPermission).toHaveBeenCalledTimes(1);
    let snap = hub.getSnapshot('s1')!;
    expect(snap.status).toBe('awaiting_permission');
    expect(snap.pendingPermission?.requestId).toBe('req-1');
    expect(snap.latestSeq).toBe(6);

    hub.publish('s1', {
      type: 'permission_resolved',
      requestId: 'req-1',
      optionId: 'allow',
      outcome: 'selected',
    });
    hub.publish('s1', { type: 'text_delta', delta: 'world!' });
    hub.publish('s1', { type: 'turn_completed', stopReason: 'end_turn' });

    expect(onTurnCompleted).toHaveBeenCalledTimes(1);
    snap = hub.getSnapshot('s1')!;
    expect(snap.status).toBe('idle');
    expect(snap.pendingPermission).toBeNull();
    expect(snap.messages).toHaveLength(2);
    expect(snap.messages[1]?.blocks?.map((b) => b.type)).toEqual([
      'thought',
      'text',
      'tool_call',
      'text',
    ]);
    expect(overviewClient.messages.at(-1)).toMatchObject({
      type: 'overview_state',
      sessions: [{ sessionId: 's1', status: 'idle', pendingPermissionCount: 0 }],
    });
  });

  it('replays exact delta events when lastSeq is inside RingBuffer and falls back to snapshot on overflow or restart', () => {
    const hub = new SessionEventHub({ ringBufferCapacity: 4 });
    hub.ensureSession({ sessionId: 's1', workspaceId: 'w1', cwd: '/repo' });

    for (let i = 1; i <= 6; i += 1) {
      hub.publish('s1', { type: 'text_delta', delta: `chunk-${i} ` });
    }
    // Ring buffer now holds seq [3, 4, 5, 6]
    // 1. Inside buffer window (lastSeq = 4 -> replays 5, 6)
    const clientInWindow = createMemorySink();
    hub.subscribeSession('s1', clientInWindow.sink, 4);
    expect(clientInWindow.messages.map((m) => m.type)).toEqual([
      'session_event',
      'session_event',
      'subscribed',
    ]);
    expect(clientInWindow.messages[0]).toMatchObject({ type: 'session_event', seq: 5 });
    expect(clientInWindow.messages[1]).toMatchObject({ type: 'session_event', seq: 6 });
    expect(clientInWindow.messages[2]).toMatchObject({ type: 'subscribed', lastSeq: 6, replayed: 2 });

    // 2. Exact lower boundary (lastSeq = 2 == oldestSeq - 1 -> replays 3, 4, 5, 6)
    const clientExactBoundary = createMemorySink();
    hub.subscribeSession('s1', clientExactBoundary.sink, 2);
    expect(clientExactBoundary.messages.filter((m) => m.type === 'session_event')).toHaveLength(4);
    expect(clientExactBoundary.messages.at(-1)).toMatchObject({
      type: 'subscribed',
      lastSeq: 6,
      replayed: 4,
    });

    // 3. Overflowed window (lastSeq = 1 < oldestSeq - 1 -> snapshot fallback)
    const clientOverflow = createMemorySink();
    hub.subscribeSession('s1', clientOverflow.sink, 1);
    expect(clientOverflow.messages[0]?.type).toBe('session_snapshot');
    expect(clientOverflow.messages[1]).toMatchObject({ type: 'subscribed', lastSeq: 6, replayed: 0 });

    // 4. Stale higher seq after server restart (lastSeq = 99 > latestSeq -> snapshot fallback)
    const clientRestart = createMemorySink();
    hub.subscribeSession('s1', clientRestart.sink, 99);
    expect(clientRestart.messages[0]?.type).toBe('session_snapshot');
  });

  it('preserves pendingPermission in snapshot fallback when reconnecting', () => {
    const hub = new SessionEventHub({ ringBufferCapacity: 2 });
    hub.ensureSession({ sessionId: 's1', workspaceId: 'w1', cwd: '/repo' });
    hub.publish('s1', {
      type: 'permission_request',
      permission: {
        requestId: 'req-9',
        sessionId: 's1',
        toolCall: { toolCallId: 't9', title: 'Write file' },
        options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
        createdAt: '2026-11-19T10:00:00Z',
      },
    });
    hub.publish('s1', { type: 'thought_delta', delta: 'a' });
    hub.publish('s1', { type: 'thought_delta', delta: 'b' });

    const client = createMemorySink();
    hub.subscribeSession('s1', client.sink, 0);
    expect(client.messages[0]?.type).toBe('session_snapshot');
    const snapMsg = client.messages[0] as Extract<ServerWsMessage, { type: 'session_snapshot' }>;
    expect(snapMsg.snapshot.status).toBe('awaiting_permission');
    expect(snapMsg.snapshot.pendingPermission?.requestId).toBe('req-9');
  });

  it('suppresses live events, running status, and V2 hooks during hydration', () => {
    const onTurnCompleted = vi.fn();
    const hub = new SessionEventHub({ hooks: { onTurnCompleted } });
    hub.ensureSession({ sessionId: 'hist', workspaceId: 'w1', cwd: '/repo' });
    const liveClient = createMemorySink();
    hub.subscribeSession('hist', liveClient.sink);

    hub.beginHydration('hist');
    hub.publish('hist', {
      type: 'user_message',
      messageId: 'm1',
      text: 'Old question',
      timestamp: '2026-11-18T10:00:00Z',
    });
    hub.publish('hist', { type: 'text_delta', delta: 'Old answer' });
    hub.publish('hist', { type: 'turn_completed', stopReason: 'end_turn' });
    hub.endHydration('hist');

    expect(onTurnCompleted).not.toHaveBeenCalled();
    // No live session_event messages pushed during hydration
    expect(liveClient.messages.some((m) => m.type === 'session_event')).toBe(false);

    const snap = hub.getSnapshot('hist')!;
    expect(snap.status).toBe('idle');
    expect(snap.messages).toHaveLength(2);
    expect(snap.messages[1]?.blocks?.[0]).toMatchObject({ type: 'text', text: 'Old answer' });
  });

  it('forces session_snapshot on epoch mismatch and maintains parallel permission queue FIFO order', () => {
    const hub = new SessionEventHub({ ringBufferCapacity: 20 });
    const sInit = hub.ensureSession({ sessionId: 's-epoch', workspaceId: 'w1', cwd: '/repo' });
    const firstEpoch = sInit.epoch;
    hub.publish('s-epoch', {
      type: 'user_message',
      messageId: 'u1',
      text: 'Before hydration',
      timestamp: '2026-11-19T10:00:00Z',
    });

    // Hydration generates a new epoch; publish one live event afterward so RingBuffer has seq=2..2
    hub.beginHydration('s-epoch');
    hub.publish('s-epoch', {
      type: 'user_message',
      messageId: 'u2',
      text: 'Hydrated turn',
      timestamp: '2026-11-19T10:01:00Z',
    });
    hub.endHydration('s-epoch');

    const newEpoch = hub.getSnapshot('s-epoch')!.epoch;
    expect(newEpoch).not.toBe(firstEpoch);

    hub.publish('s-epoch', {
      type: 'user_message',
      messageId: 'u3',
      text: 'Live after hydration',
      timestamp: '2026-11-19T10:01:30Z',
    });

    const staleClient = createMemorySink();
    hub.subscribeSession('s-epoch', staleClient.sink, 1, firstEpoch);
    expect(staleClient.messages[0]?.type).toBe('session_snapshot');

    const freshClient = createMemorySink();
    hub.subscribeSession('s-epoch', freshClient.sink, 1, newEpoch);
    expect(freshClient.messages[0]?.type).toBe('session_event');
    expect(freshClient.messages[1]).toMatchObject({
      type: 'subscribed',
      replayed: 1,
      epoch: newEpoch,
    });

    // Two parallel permission requests queue cleanly and resolve in order without dropping status
    hub.publish('s-epoch', {
      type: 'permission_request',
      permission: {
        requestId: 'req-1',
        sessionId: 's-epoch',
        toolCall: { toolCallId: 't1', title: 'Tool 1' },
        options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
        createdAt: '2026-11-19T10:02:00Z',
      },
    });
    hub.publish('s-epoch', {
      type: 'permission_request',
      permission: {
        requestId: 'req-2',
        sessionId: 's-epoch',
        toolCall: { toolCallId: 't2', title: 'Tool 2' },
        options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
        createdAt: '2026-11-19T10:02:01Z',
      },
    });

    let snap = hub.getSnapshot('s-epoch')!;
    expect(snap.pendingPermissions.map((p) => p.requestId)).toEqual(['req-1', 'req-2']);
    expect(snap.pendingPermission?.requestId).toBe('req-1');
    expect(snap.status).toBe('awaiting_permission');

    hub.publish('s-epoch', {
      type: 'permission_resolved',
      requestId: 'req-1',
      optionId: 'allow',
      outcome: 'selected',
    });
    snap = hub.getSnapshot('s-epoch')!;
    expect(snap.pendingPermissions.map((p) => p.requestId)).toEqual(['req-2']);
    expect(snap.pendingPermission?.requestId).toBe('req-2');
    expect(snap.status).toBe('awaiting_permission');

    hub.publish('s-epoch', {
      type: 'permission_resolved',
      requestId: 'req-2',
      optionId: 'allow',
      outcome: 'selected',
    });
    snap = hub.getSnapshot('s-epoch')!;
    expect(snap.pendingPermissions).toEqual([]);
    expect(snap.pendingPermission).toBeNull();
    expect(snap.status).toBe('running');
  });

  it('counts one step per user prompt and per tool call', () => {
    const hub = new SessionEventHub({ ringBufferCapacity: 20, countSteps: true });
    hub.ensureSession({ sessionId: 's-steps', workspaceId: 'w1', cwd: '/repo' });

    hub.publish('s-steps', {
      type: 'user_message',
      messageId: 'u1',
      text: 'Inspect the project',
      timestamp: '2026-12-01T10:00:00Z',
    });
    // The same prompt arriving in chunks is still one step.
    hub.publish('s-steps', {
      type: 'user_message',
      messageId: 'u1',
      text: ' and the tests',
      timestamp: '2026-12-01T10:00:01Z',
    });
    expect(hub.getStepCount('s-steps')).toBe(1);

    hub.publish('s-steps', { type: 'tool_call', toolCallId: 'tc1', title: 'Read', status: 'pending' });
    // A tool call update repeats the id, so it is not a second step.
    hub.publish('s-steps', { type: 'tool_call', toolCallId: 'tc1', status: 'completed' });
    hub.publish('s-steps', { type: 'tool_call', toolCallId: 'tc2', title: 'Write', status: 'pending' });
    expect(hub.getStepCount('s-steps')).toBe(3);

    const overview = hub.getOverview().find((item) => item.sessionId === 's-steps');
    expect(overview?.stepCount).toBe(3);
  });

  it('keeps the persisted step count when the replay covers fewer steps', () => {
    const hub = new SessionEventHub({ countSteps: true });
    hub.ensureSession({ sessionId: 's-replay', workspaceId: 'w1', cwd: '/repo' });

    hub.beginHydration('s-replay');
    hub.publish('s-replay', {
      type: 'user_message',
      messageId: 'u1',
      text: 'Only prompt',
      timestamp: '2026-12-01T10:00:00Z',
    });
    hub.endHydration('s-replay', { stepBaseline: 42 });
    expect(hub.getStepCount('s-replay')).toBe(42);

    // A replay that covers more than the baseline wins.
    hub.beginHydration('s-replay');
    hub.publish('s-replay', {
      type: 'user_message',
      messageId: 'u2',
      text: 'Prompt',
      timestamp: '2026-12-01T11:00:00Z',
    });
    hub.publish('s-replay', { type: 'tool_call', toolCallId: 'tc1', title: 'Read', status: 'pending' });
    hub.endHydration('s-replay', { stepBaseline: 2 });
    expect(hub.getStepCount('s-replay')).toBe(2);
  });

  it('counts nothing while the step counting is switched off', () => {
    const hub = new SessionEventHub();
    hub.ensureSession({ sessionId: 's-off', workspaceId: 'w1', cwd: '/repo' });

    hub.publish('s-off', {
      type: 'user_message',
      messageId: 'u1',
      text: 'Inspect the project',
      timestamp: '2026-12-01T10:00:00Z',
    });
    hub.publish('s-off', { type: 'tool_call', toolCallId: 'tc1', title: 'Read', status: 'pending' });

    expect(hub.isStepCountingEnabled()).toBe(false);
    expect(hub.getStepCount('s-off')).toBeUndefined();
    const overview = hub.getOverview().find((item) => item.sessionId === 's-off');
    expect(overview?.stepCount).toBeUndefined();
  });

  it('tracks hasCompletedWork and lastCompletedAt on turn completion and hydration', () => {
    const hub = new SessionEventHub({ ringBufferCapacity: 20 });
    hub.ensureSession({ sessionId: 's-work', workspaceId: 'w1', cwd: '/repo' });
    expect(hub.getSessionWorkMeta('s-work')).toEqual({
      hasCompletedWork: false,
      lastCompletedAt: null,
    });

    hub.publish('s-work', {
      type: 'user_message',
      messageId: 'u1',
      text: 'Do work',
      timestamp: '2026-11-19T12:00:00Z',
    });
    hub.publish('s-work', { type: 'text_delta', delta: 'Done!' }, '2026-11-19T12:00:05Z');
    hub.publish('s-work', { type: 'turn_completed', stopReason: 'end_turn' }, '2026-11-19T12:00:06Z');

    expect(hub.getSessionWorkMeta('s-work')).toEqual({
      hasCompletedWork: true,
      lastCompletedAt: '2026-11-19T12:00:06Z',
    });
    const overview = hub.getOverview().find((item) => item.sessionId === 's-work');
    expect(overview?.hasCompletedWork).toBe(true);
    expect(overview?.lastCompletedAt).toBe('2026-11-19T12:00:06Z');

    // Hydrated session with assistant message also marks hasCompletedWork
    hub.ensureSession({ sessionId: 's-hist', workspaceId: 'w1', cwd: '/repo', updatedAt: '2026-11-19T11:00:00Z' });
    hub.beginHydration('s-hist');
    hub.publish('s-hist', {
      type: 'user_message',
      messageId: 'u-h',
      text: 'Old prompt',
      timestamp: '2026-11-19T11:00:00Z',
    });
    hub.publish('s-hist', { type: 'text_delta', delta: 'Old result' }, '2026-11-19T11:00:05Z');
    hub.publish('s-hist', { type: 'turn_completed', stopReason: 'end_turn' }, '2026-11-19T11:00:06Z');
    hub.endHydration('s-hist');

    expect(hub.getSessionWorkMeta('s-hist').hasCompletedWork).toBe(true);
  });
});
