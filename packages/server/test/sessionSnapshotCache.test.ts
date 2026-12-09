import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ServerWsMessage, SessionSnapshot } from '@agy-acp/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionEventHub, tailSnapshot } from '../src/hub/sessionEventHub.js';
import { SessionSnapshotCache } from '../src/hub/sessionSnapshotCache.js';

describe('SessionSnapshotCache & SessionEventHub hydration/restore', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-snapcache-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('persists, normalizes, and deletes a session snapshot on disk', async () => {
    const cache = new SessionSnapshotCache(tmpDir);
    const snapshot: SessionSnapshot = {
      sessionId: 'sess-cache-1',
      epoch: 'old-epoch',
      workspaceId: 'ws-1',
      cwd: '/tmp/project',
      additionalDirectories: [],
      title: 'Cached Session',
      status: 'running',
      isLoaded: true,
      updatedAt: '2026-12-03T00:00:00.000Z',
      latestSeq: 12,
      configOptions: [],
      messages: [
        {
          id: 'm1',
          role: 'user',
          text: 'hello',
          timestamp: '2026-12-03T00:00:00.000Z',
        },
        {
          id: 'm2',
          role: 'assistant',
          text: 'world',
          stopReason: 'end_turn',
          timestamp: '2026-12-03T00:00:01.000Z',
        },
      ],
      pendingPermission: null,
      pendingPermissions: [],
      error: { message: 'transient', timestamp: '2026-12-03T00:00:00.000Z' },
      queuedPrompts: [],
      availableCommands: [],
      usage: null,
    };

    await cache.write(snapshot);
    const restored = await cache.read('sess-cache-1');
    expect(restored).not.toBeNull();
    expect(restored?.cachedUpdatedAt).toBe('2026-12-03T00:00:00.000Z');
    expect(restored?.snapshot.status).toBe('idle');
    expect(restored?.snapshot.error).toBeNull();
    expect(restored?.snapshot.messages).toHaveLength(2);

    await cache.delete('sess-cache-1');
    await expect(cache.read('sess-cache-1')).resolves.toBeNull();
  });

  it('keeps the newest snapshot when writes for one session overlap', async () => {
    const cache = new SessionSnapshotCache(tmpDir);
    const snapshot = (title: string, updatedAt: string): SessionSnapshot => ({
      sessionId: 'sess-race-1',
      epoch: 'e1',
      workspaceId: null,
      cwd: '/tmp/repo',
      additionalDirectories: [],
      title,
      status: 'idle',
      isLoaded: true,
      updatedAt,
      latestSeq: 1,
      configOptions: [],
      messages: [],
      pendingPermission: null,
      pendingPermissions: [],
      error: null,
      queuedPrompts: [],
      availableCommands: [],
      usage: null,
    });

    // The manager writes the cache without awaiting it, so the writes for one
    // session overlap. The newest snapshot must be the one that survives.
    const writes = [
      cache.write(snapshot('oldest', '2026-12-03T00:00:00.000Z')),
      cache.write(snapshot('older', '2026-12-03T00:00:01.000Z')),
      cache.write(snapshot('newest', '2026-12-03T00:00:02.000Z')),
    ];
    await Promise.all(writes);

    const restored = await cache.read('sess-race-1');
    expect(restored?.snapshot.title).toBe('newest');
  });

  it('restores a cached snapshot into SessionEventHub and streams hydration chunks', () => {
    const hub = new SessionEventHub({ countSteps: true });
    const sent: ServerWsMessage[] = [];
    const sink = { send: (msg: ServerWsMessage) => sent.push(msg) };

    const restored = hub.restoreSnapshot(
      {
        sessionId: 'sess-hub-1',
        epoch: 'old',
        workspaceId: null,
        cwd: '/tmp/repo',
        additionalDirectories: [],
        title: 'Restored',
        status: 'idle',
        isLoaded: true,
        updatedAt: '2026-12-03T00:00:00.000Z',
        latestSeq: 5,
        configOptions: [],
        messages: [
          {
            id: 'm1',
            role: 'assistant',
            text: 'hi',
            stopReason: 'end_turn',
            timestamp: '2026-12-03T00:00:00.000Z',
          },
        ],
        pendingPermission: null,
        pendingPermissions: [],
        error: null,
        queuedPrompts: [],
        availableCommands: [],
        usage: null,
      },
      { stepBaseline: 3 },
    );

    expect(restored.isLoaded).toBe(true);
    expect(restored.latestSeq).toBe(0);
    expect(hub.getSessionWorkMeta('sess-hub-1').hasCompletedWork).toBe(true);

    hub.subscribeSession('sess-hub-1', sink);
    sent.length = 0;

    hub.beginHydration('sess-hub-1');
    hub.publish('sess-hub-1', {
      type: 'user_message',
      messageId: 'u1',
      text: 'first',
      timestamp: '2026-12-03T00:00:00.000Z',
    });
    expect(sent.some((m) => m.type === 'session_snapshot')).toBe(true);

    hub.endHydration('sess-hub-1', { stepBaseline: 3 });
    expect(sent.some((m) => m.type === 'subscribed')).toBe(true);
  });

  it('trims long snapshots to the latest window and paginates earlier messages', () => {
    const hub = new SessionEventHub();
    const messages = Array.from({ length: 55 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
      text: `msg ${i}`,
      timestamp: '2026-12-03T00:00:00.000Z',
    }));
    const fullSnapshot: SessionSnapshot = {
      sessionId: 'sess-long',
      epoch: 'e1',
      workspaceId: null,
      cwd: '/tmp/repo',
      additionalDirectories: [],
      title: 'Long',
      status: 'idle',
      isLoaded: true,
      updatedAt: '2026-12-03T00:00:00.000Z',
      latestSeq: 0,
      configOptions: [],
      messages,
      pendingPermission: null,
      pendingPermissions: [],
      error: null,
      queuedPrompts: [],
      availableCommands: [],
      usage: null,
    };
    hub.restoreSnapshot(fullSnapshot);

    const trimmed = tailSnapshot(fullSnapshot, 20);
    expect(trimmed.messages).toHaveLength(20);
    expect(trimmed.messages[0]?.id).toBe('m-35');
    expect(trimmed.hasMoreMessages).toBe(true);
    expect(trimmed.totalMessages).toBe(55);

    const page1 = hub.getEarlierMessages('sess-long', 'm-35', 20);
    expect(page1.messages).toHaveLength(20);
    expect(page1.messages[0]?.id).toBe('m-15');
    expect(page1.hasMoreMessages).toBe(true);

    const page2 = hub.getEarlierMessages('sess-long', 'm-15', 20);
    expect(page2.messages).toHaveLength(15);
    expect(page2.messages[0]?.id).toBe('m-0');
    expect(page2.hasMoreMessages).toBe(false);
  });
});
