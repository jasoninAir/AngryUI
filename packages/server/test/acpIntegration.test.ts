import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ServerWsMessage } from '@agy-acp/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionManager } from '../src/acp/sessionManager.js';
import { ConfigStore, DEFAULT_APP_CONFIG } from '../src/config/configStore.js';
import { ConflictError, FileTooLargeError, SecurityError } from '../src/errors.js';
import { SessionEventHub, type WsClientSink } from '../src/hub/sessionEventHub.js';
import { WorkspaceRegistry } from '../src/workspace/workspaceRegistry.js';

const MOCK_SERVER_PATH = path.resolve(import.meta.dirname, 'mockAcpServer.mjs');

function createWsCollector(): { sink: WsClientSink; messages: ServerWsMessage[] } {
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

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

describe('ACP Adapter & SessionManager Integration (Mock ACP Server)', () => {
  let tmpRoot: string;
  let workspaceDir: string;
  let extraDir: string;
  let configStore: ConfigStore;
  let registry: WorkspaceRegistry;
  let hub: SessionEventHub;
  let manager: SessionManager;
  let workspaceId: string;
  let currentNow: number;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-int-test-'));
    workspaceDir = path.join(tmpRoot, 'ws');
    extraDir = path.join(tmpRoot, 'extra');
    await fs.mkdir(workspaceDir, { recursive: true });
    await fs.mkdir(extraDir, { recursive: true });

    configStore = new ConfigStore(path.join(tmpRoot, 'config.json'));
    const cfg = await configStore.load();
    cfg.allowedRoots = [tmpRoot];
    cfg.agy.binPath = process.execPath;
    cfg.agy.proxyEnv = { HTTPS_PROXY: 'http://127.0.0.1:7890' };
    cfg.server.idleTimeoutMinutes = 30;
    await configStore.save(cfg);

    registry = new WorkspaceRegistry(configStore, { defaultAllowedRoots: [tmpRoot] });
    const ws = await registry.addWorkspace({ path: workspaceDir, name: 'TestWS' });
    workspaceId = ws.id;

    hub = new SessionEventHub({ ringBufferCapacity: 50 });
    currentNow = 1_700_000_000_000;
    manager = new SessionManager(configStore, registry, hub, {
      runtimeConfig: {
        ...DEFAULT_APP_CONFIG,
        agy: {
          binPath: process.execPath,
          proxyEnv: { HTTPS_PROXY: 'http://127.0.0.1:7890' },
        },
        server: { host: '127.0.0.1', port: 8787, idleTimeoutMinutes: 30 },
      },
      spawnArgs: [MOCK_SERVER_PATH],
      idleCheckIntervalMs: 0,
      now: () => currentNow,
    });
  });

  afterEach(async () => {
    await manager.shutdownAll();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('probes health, lists sessions normalizing zero timestamps, and propagates proxyEnv', async () => {
    const health = await manager.probeHealth();
    expect(health.ok).toBe(true);
    expect(health.agentInfo?.name).toBe('Mock ACP Server');

    const listed = await manager.listSessions();
    const zeroSession = listed.sessions.find((s) => s.sessionId === 'hist-zero-ts');
    const validSession = listed.sessions.find((s) => s.sessionId === 'hist-valid');
    expect(zeroSession?.updatedAt).toBeNull();
    expect(validSession?.updatedAt).toBe('2026-11-18T12:00:00.000Z');
    // Unassigned sessions appear in the unassigned group with null timestamp sorted last
    expect(listed.sessions.at(-1)?.sessionId).toBe('hist-zero-ts');

    const snap = await manager.createSession({ workspaceId });
    expect(snap.configOptions.map((c) => c.id)).toEqual(['model', 'thought_level', 'mode']);

    await waitFor(() => (hub.getSnapshot(snap.sessionId)?.availableCommands.length ?? 0) > 0);
    expect(hub.getSnapshot(snap.sessionId)?.availableCommands.map((c) => c.name)).toEqual([
      'goal',
      'review',
    ]);

    await manager.sendPrompt(snap.sessionId, { text: 'trigger:env' });
    await manager.waitForTurn(snap.sessionId);
    const afterEnv = hub.getSnapshot(snap.sessionId)!;
    const replyBlock = afterEnv.messages.at(-1)?.blocks?.find((b) => b.type === 'text');
    expect(replyBlock?.type === 'text' ? replyBlock.text : '').toContain(
      'HTTPS_PROXY=http://127.0.0.1:7890',
    );
    // The model in effect when the turn started is recorded on the reply
    const modelId = afterEnv.configOptions.find((c) => c.id === 'model')?.currentValue;
    expect(afterEnv.messages.at(-1)?.modelId).toBe(modelId);
  });

  it('handles embeddedContext files, images, config switching, and security limits', async () => {
    const fileOk = path.join(workspaceDir, 'hello.ts');
    const fileBig = path.join(workspaceDir, 'huge.txt');
    const outsideFile = path.join(tmpRoot, 'outside.txt');
    await fs.writeFile(fileOk, 'const a = 1;', 'utf8');
    await fs.writeFile(fileBig, 'x'.repeat(300 * 1024), 'utf8');
    await fs.writeFile(outsideFile, 'secret', 'utf8');

    const snap = await manager.createSession({ workspaceId, additionalDirectories: [extraDir] });
    const updatedConfigs = await manager.setConfig(snap.sessionId, 'thought_level', 'high');
    expect(updatedConfigs.find((c) => c.id === 'thought_level')?.currentValue).toBe('high');

    await expect(
      manager.sendPrompt(snap.sessionId, { text: 'bad', files: [outsideFile] }),
    ).rejects.toThrow(SecurityError);
    await expect(
      manager.sendPrompt(snap.sessionId, { text: 'big', files: [fileBig] }),
    ).rejects.toThrow(FileTooLargeError);

    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
    await manager.sendPrompt(snap.sessionId, {
      text: 'Check this',
      files: [fileOk],
      images: [{ mimeType: 'image/png', data: pngBase64 }],
    });
    await manager.waitForTurn(snap.sessionId);

    const finalSnap = hub.getSnapshot(snap.sessionId)!;
    expect(finalSnap.usage?.used).toBe(512);
    const reply = finalSnap.messages.at(-1)?.blocks?.find((b) => b.type === 'text');
    expect(reply?.type === 'text' ? reply.text : '').toContain('Echo(text,resource,image)');
    expect(reply?.type === 'text' ? reply.text : '').toContain('const a = 1;');
  });

  it('handles permission request, blocks concurrent prompt while awaiting_permission, and survives WS reconnect', async () => {
    const snap = await manager.createSession({ workspaceId });
    const client1 = createWsCollector();
    hub.subscribeSession(snap.sessionId, client1.sink);

    await manager.sendPrompt(snap.sessionId, { text: 'trigger:permission' });
    await waitFor(() => hub.getSnapshot(snap.sessionId)?.status === 'awaiting_permission');

    const seqBeforeDisconnect = hub.getSnapshot(snap.sessionId)!.latestSeq;
    const reqId = hub.getSnapshot(snap.sessionId)!.pendingPermission!.requestId;

    // Sending another prompt while awaiting_permission must fail with ConflictError
    await expect(manager.sendPrompt(snap.sessionId, { text: 'another' })).rejects.toThrow(
      ConflictError,
    );

    // Reconnect client without seq (snapshot fallback) and with seq=1 (delta replay) and verify pendingPermission is present
    const clientSnap = createWsCollector();
    hub.subscribeSession(snap.sessionId, clientSnap.sink);
    expect(clientSnap.messages[0]?.type).toBe('session_snapshot');
    const reconnectedSnap = (
      clientSnap.messages[0] as Extract<ServerWsMessage, { type: 'session_snapshot' }>
    ).snapshot;
    expect(reconnectedSnap.pendingPermission?.requestId).toBe(reqId);

    const clientDelta = createWsCollector();
    hub.subscribeSession(snap.sessionId, clientDelta.sink, 1);
    expect(
      clientDelta.messages.some(
        (m) =>
          m.type === 'session_event' &&
          m.event.type === 'permission_request' &&
          m.event.permission.requestId === reqId,
      ),
    ).toBe(true);

    manager.respondPermission(snap.sessionId, reqId, 'allow_once');
    await manager.waitForTurn(snap.sessionId);

    const doneSnap = hub.getSnapshot(snap.sessionId)!;
    expect(doneSnap.status).toBe('idle');
    expect(doneSnap.pendingPermission).toBeNull();
    const reply = doneSnap.messages.at(-1)?.blocks?.find((b) => b.type === 'text');
    expect(reply?.type === 'text' ? reply.text : '').toContain('Approved and executed.');
    expect(doneSnap.latestSeq).toBeGreaterThan(seqBeforeDisconnect);
  });

  it('cancels active turn cleanly via session/cancel', async () => {
    const snap = await manager.createSession({ workspaceId });
    await manager.sendPrompt(snap.sessionId, { text: 'trigger:slow' });
    await waitFor(() => (hub.getSnapshot(snap.sessionId)?.messages.at(-1)?.blocks?.length ?? 0) > 0);

    await manager.cancel(snap.sessionId);
    await manager.waitForTurn(snap.sessionId);

    const afterCancel = hub.getSnapshot(snap.sessionId)!;
    expect(afterCancel.status).toBe('idle');
    expect(afterCancel.messages.at(-1)?.stopReason).toBe('cancelled');
  });

  it('cancels a pending permission request when the turn is cancelled', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:permission' });

    await waitFor(() => {
      const s = hub.getSnapshot(sessionId);
      return (s?.pendingPermissions.length ?? 0) > 0;
    });

    await manager.cancel(sessionId);
    await manager.waitForTurn(sessionId);

    const after = hub.getSnapshot(sessionId)!;
    expect(after.pendingPermissions).toHaveLength(0);
    expect(after.messages.at(-1)?.stopReason).toBe('cancelled');
  });

  it('degrades unknown sessionUpdate and ContentBlock types to unknown_event without dropping connection', async () => {
    const snap = await manager.createSession({ workspaceId });
    await manager.sendPrompt(snap.sessionId, { text: 'trigger:unknown' });
    await manager.waitForTurn(snap.sessionId);

    const after = hub.getSnapshot(snap.sessionId)!;
    expect(after.status).toBe('idle');
    const blocks = after.messages.at(-1)?.blocks ?? [];
    expect(blocks.some((b) => b.type === 'unknown_event' && b.rawType === 'future_quantum_widget')).toBe(
      true,
    );
    expect(
      blocks.some((b) => b.type === 'unknown_event' && b.rawType === 'agent_message_chunk:hologram'),
    ).toBe(true);
    expect(blocks.some((b) => b.type === 'text' && b.text === 'still alive')).toBe(true);
  });

  it('isolates 2 concurrent sessions when one crashes mid-turn', async () => {
    const overviewCollector = createWsCollector();
    hub.subscribeOverview(overviewCollector.sink);

    const s1 = await manager.createSession({ workspaceId });
    const s2 = await manager.createSession({ workspaceId });

    await manager.sendPrompt(s1.sessionId, { text: 'trigger:crash' });
    await manager.sendPrompt(s2.sessionId, { text: 'trigger:slow' });

    await waitFor(() => hub.getSnapshot(s1.sessionId)?.status === 'error');
    expect(hub.getSnapshot(s1.sessionId)?.error?.message).toContain('42');

    // Session 2 keeps running and finishes cleanly
    await manager.waitForTurn(s2.sessionId);
    expect(hub.getSnapshot(s2.sessionId)?.status).toBe('idle');
    const s2Text = hub
      .getSnapshot(s2.sessionId)!
      .messages.at(-1)
      ?.blocks?.find((b) => b.type === 'text');
    expect(s2Text?.type === 'text' ? s2Text.text : '').toContain('step-20');

    const latestOverview = overviewCollector.messages
      .filter((m) => m.type === 'overview_state')
      .at(-1) as Extract<ServerWsMessage, { type: 'overview_state' }>;
    expect(latestOverview.sessions.find((x) => x.sessionId === s1.sessionId)?.status).toBe('error');
    expect(latestOverview.sessions.find((x) => x.sessionId === s2.sessionId)?.status).toBe('idle');
  });

  it('loads historical session bound to workspace cwd and recovers from idle reaping', async () => {
    await registry.bindSessionToWorkspace('hist-valid', workspaceId);
    const loaded = await manager.loadSession('hist-valid');
    expect(loaded.cwd).toBe(await fs.realpath(workspaceDir));
    expect(loaded.status).toBe('idle');
    expect(loaded.messages.map((m) => m.role)).toEqual(['user', 'assistant']);

    // Advance virtual clock past 30 minutes and reap idle workers
    currentNow += 31 * 60 * 1000;
    const reaped = await manager.reapIdleWorkers();
    expect(reaped).toContain('hist-valid');
    expect(hub.hasSession('hist-valid')).toBe(false);

    // Sending prompt seamlessly reloads and answers
    await manager.sendPrompt('hist-valid', { text: 'Back online' });
    await manager.waitForTurn('hist-valid');
    const reloaded = hub.getSnapshot('hist-valid')!;
    expect(reloaded.status).toBe('idle');
    expect(reloaded.messages.at(-1)?.blocks?.some((b) => b.type === 'text')).toBe(true);
  });

  it('detects authentication failures cleanly', async () => {
    const prevAuth = process.env.MOCK_AUTH_ERROR;
    process.env.MOCK_AUTH_ERROR = '1';
    try {
      await expect(manager.createSession({ workspaceId })).rejects.toThrow(/Authentication required/);
      const health = await manager.probeHealth();
      expect(health.authHealthy).toBe(false);
    } finally {
      if (prevAuth === undefined) {
        delete process.env.MOCK_AUTH_ERROR;
      } else {
        process.env.MOCK_AUTH_ERROR = prevAuth;
      }
    }
  });

  it('rejects out-of-root additionalDirectories before spawning session and deduplicates concurrent loadSession', async () => {
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-outside-dir-'));
    try {
      await expect(
        manager.createSession({ workspaceId, additionalDirectories: [outsideDir] }),
      ).rejects.toThrow(SecurityError);

      await registry.bindSessionToWorkspace('hist-valid', workspaceId);
      const [sA, sB] = await Promise.all([
        manager.loadSession('hist-valid'),
        manager.loadSession('hist-valid'),
      ]);
      expect(sA.sessionId).toBe('hist-valid');
      expect(sB.sessionId).toBe('hist-valid');
      expect(sA.messages).toHaveLength(2);
      expect(sB.messages).toHaveLength(2);
    } finally {
      await fs.rm(outsideDir, { recursive: true, force: true });
    }
  });

  it('queues a message while the agent is running and sends it after the turn ends', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:slow' });
    // sendPrompt returns once the prompt is dispatched, so the agent is running now.
    expect(hub.getSnapshot(sessionId)?.status).toBe('running');

    const queued = await manager.sendPrompt(
      sessionId,
      { text: '顺便提一下 ORANGE' },
      'queue',
    );
    expect(queued.messageId).toBeTruthy();

    const during = hub.getSnapshot(sessionId)!;
    expect(during.queuedPrompts).toHaveLength(1);
    expect(during.queuedPrompts[0]?.text).toBe('顺便提一下 ORANGE');
    // The queued message must not appear in the transcript yet.
    expect(during.messages.some((m) => m.text === '顺便提一下 ORANGE')).toBe(false);

    await waitFor(() => {
      const s = hub.getSnapshot(sessionId);
      return (
        (s?.messages.some((m) => m.text === '顺便提一下 ORANGE') ?? false) &&
        (s?.queuedPrompts.length ?? 0) === 0
      );
    }, 8000);

    const after = hub.getSnapshot(sessionId)!;
    const queuedIdx = after.messages.findIndex((m) => m.text === '顺便提一下 ORANGE');
    expect(queuedIdx).toBeGreaterThan(0);
    // It lands right after the assistant turn it was queued behind.
    expect(after.messages[queuedIdx - 1]?.role).toBe('assistant');
  });

  it('interrupts the running turn and sends the new message immediately', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:slow' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');

    await manager.sendPrompt(sessionId, { text: '改成做另一件事' }, 'interrupt');

    await waitFor(() => {
      const s = hub.getSnapshot(sessionId);
      return s?.messages.some((m) => m.text === '改成做另一件事') ?? false;
    });

    const after = hub.getSnapshot(sessionId)!;
    expect(after.messages.some((m) => m.stopReason === 'cancelled')).toBe(true);
  });

  it('keeps refusing a plain send while the agent is running', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:slow' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');

    await expect(manager.sendPrompt(sessionId, { text: 'busy' })).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it('removes and clears queued prompts', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:slow' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');

    const first = await manager.sendPrompt(sessionId, { text: 'first' }, 'queue');
    await manager.sendPrompt(sessionId, { text: 'second' }, 'queue');
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(2);

    await manager.removeQueuedPrompt(sessionId, first.messageId);
    expect(hub.getSnapshot(sessionId)?.queuedPrompts.map((q) => q.text)).toEqual(['second']);

    await manager.clearQueuedPrompts(sessionId);
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(0);
  });

  it('persists session config on setConfig and restores it on session reload', async () => {
    const session = await manager.createSession({ workspaceId });
    const sid = session.sessionId;

    await manager.setConfig(sid, 'model', 'gemini-flash');
    await manager.setConfig(sid, 'thought_level', 'high');

    const savedConfig = await configStore.load();
    expect(savedConfig.sessionConfigs?.[sid]).toMatchObject({
      model: 'gemini-flash',
      thought_level: 'high',
    });

    // Close session to terminate the worker
    await manager.closeSession(sid);

    // Re-load session: worker starts fresh, but session configs must be restored
    const reloaded = await manager.loadSession(sid);
    const modelOpt = reloaded.configOptions.find((o) => o.id === 'model');
    const thoughtOpt = reloaded.configOptions.find((o) => o.id === 'thought_level');
    expect(modelOpt?.currentValue).toBe('gemini-flash');
    expect(thoughtOpt?.currentValue).toBe('high');
  });
});
