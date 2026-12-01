import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ServerWsMessage, SessionSnapshot } from '@agy-acp/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SessionManager } from '../src/acp/sessionManager.js';
import { ConfigStore, DEFAULT_APP_CONFIG } from '../src/config/configStore.js';
import { ConflictError, FileTooLargeError, SecurityError, ValidationError } from '../src/errors.js';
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

/** All text the agent itself produced (assistant messages only, never user bubbles). */
function agentTexts(snapshot: SessionSnapshot | undefined): string[] {
  if (!snapshot) return [];
  return snapshot.messages
    .filter((m) => m.role === 'assistant')
    .flatMap((m) => (m.blocks ?? []).flatMap((b) => (b.type === 'text' ? [b.text] : [])));
}

/** True when the server published a `session_error` event for the session. */
function hasSessionErrorEvent(messages: ServerWsMessage[]): boolean {
  return messages.some((m) => m.type === 'session_event' && m.event.type === 'session_error');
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
    // A turn that ends writes the session's step count back to the config
    // file, and that write can land while the tree is being removed.
    await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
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

  it('hands the auto-compact threshold to the worker as an environment variable', async () => {
    const cfg = await configStore.load();
    cfg.agy.autoCompactOverride = '250K';
    await configStore.save(cfg);

    const snap = await manager.createSession({ workspaceId });
    await manager.sendPrompt(snap.sessionId, { text: 'trigger:env' });
    await manager.waitForTurn(snap.sessionId);

    const reply = agentTexts(hub.getSnapshot(snap.sessionId)).join('\n');
    expect(reply).toContain('AGY_CLI_AUTO_COMPACT_OVERRIDE=250000');
  });

  it('surfaces the agent compaction lifecycle and its notices', async () => {
    const snap = await manager.createSession({ workspaceId });
    await manager.sendPrompt(snap.sessionId, { text: 'trigger:compact' });
    await manager.waitForTurn(snap.sessionId);

    const blocks = (hub.getSnapshot(snap.sessionId)?.messages ?? []).flatMap((m) => m.blocks ?? []);
    const compaction = blocks.find((b) => b.type === 'compaction');
    expect(compaction).toMatchObject({
      compactionId: 'cmp-1',
      status: 'completed',
      text: 'Summary of the conversation so far.',
    });
    const notice = blocks.find((b) => b.type === 'notice');
    expect(notice).toMatchObject({
      level: 'warning',
      title: 'Context was compacted',
    });
    // Not a single update fell through to the unknown-event card.
    expect(blocks.filter((b) => b.type === 'unknown_event')).toHaveLength(0);
  });

  it('leaves the auto-compact threshold to the CLI when it is not configured', async () => {
    const snap = await manager.createSession({ workspaceId });
    await manager.sendPrompt(snap.sessionId, { text: 'trigger:env' });
    await manager.waitForTurn(snap.sessionId);

    const reply = agentTexts(hub.getSnapshot(snap.sessionId)).join('\n');
    expect(reply).toContain('AGY_CLI_AUTO_COMPACT_OVERRIDE=');
    expect(reply).not.toContain('AGY_CLI_AUTO_COMPACT_OVERRIDE=2');
  });

  it('silently triggers /compact after end_turn when usage reaches the configured threshold', async () => {
    const cfg = await configStore.load();
    cfg.agy.autoCompactOverride = '300K';
    await configStore.save(cfg);

    const snap = await manager.createSession({ workspaceId });
    await manager.sendPrompt(snap.sessionId, { text: 'trigger:high_usage' });

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const current = hub.getSnapshot(snap.sessionId);
      const hasCompacted = current?.messages
        .flatMap((m) => m.blocks ?? [])
        .some((b) => b.type === 'compaction' && b.compactionId === 'cmp-auto-1' && b.status === 'completed');
      if (hasCompacted && current?.status === 'idle') break;
      await new Promise((r) => setTimeout(r, 25));
    }

    const finalSnap = hub.getSnapshot(snap.sessionId);
    expect(finalSnap?.status).toBe('idle');
    expect(finalSnap?.usage?.used).toBe(48000);
    const blocks = (finalSnap?.messages ?? []).flatMap((m) => m.blocks ?? []);
    expect(blocks.find((b) => b.type === 'compaction' && b.compactionId === 'cmp-auto-1')).toMatchObject({
      status: 'completed',
      text: 'Auto compacted at turn end.',
    });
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

    // Two things report this crash: the transport rejects the in-flight
    // prompt ("connection closed") and the worker's exit names the code. They
    // race, so wait for the reason rather than for whichever lands first.
    await waitFor(() =>
      Boolean(hub.getSnapshot(s1.sessionId)?.error?.message?.includes('42')),
    );
    expect(hub.getSnapshot(s1.sessionId)?.status).toBe('error');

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
    const events = createWsCollector();
    hub.subscribeSession(sessionId, events.sink);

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

    // The agent really received the queued message: it echoed it back. Without
    // this the test would still pass if the message was only rendered locally
    // while the agent refused the concurrent prompt.
    await waitFor(
      () => agentTexts(hub.getSnapshot(sessionId)).some((t) => t.includes('顺便提一下 ORANGE')),
      8000,
    );

    const after = hub.getSnapshot(sessionId)!;
    const queuedIdx = after.messages.findIndex((m) => m.text === '顺便提一下 ORANGE');
    expect(queuedIdx).toBeGreaterThan(0);
    // It lands right after the assistant turn it was queued behind.
    expect(after.messages[queuedIdx - 1]?.role).toBe('assistant');
    expect(agentTexts(after).some((t) => t.includes('顺便提一下 ORANGE'))).toBe(true);
    // No error was raised while the queue drained.
    expect(after.error).toBeNull();
    expect(hasSessionErrorEvent(events.messages)).toBe(false);
  });

  it('interrupts the running turn and sends the new message immediately', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;
    const events = createWsCollector();
    hub.subscribeSession(sessionId, events.sink);

    await manager.sendPrompt(sessionId, { text: 'trigger:slow' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');

    await manager.sendPrompt(sessionId, { text: '改成做另一件事' }, 'interrupt');

    // The agent echoed the replacement message: it really received it.
    await waitFor(
      () => agentTexts(hub.getSnapshot(sessionId)).some((t) => t.includes('改成做另一件事')),
      8000,
    );

    const after = hub.getSnapshot(sessionId)!;
    expect(after.messages.some((m) => m.stopReason === 'cancelled')).toBe(true);
    expect(agentTexts(after).some((t) => t.includes('改成做另一件事'))).toBe(true);
    expect(after.error).toBeNull();
    expect(hasSessionErrorEvent(events.messages)).toBe(false);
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

  /**
   * White-box on purpose: the ACP SDK rejects in-flight requests when the
   * connection is closed, so a late *successful* prompt response cannot be
   * produced from the outside. The private `handlePromptResponse` is called
   * directly to simulate that response arriving after the worker was replaced.
   * Do not "fix" this into a black-box test — it cannot pass.
   */
  it('ignores a prompt response that arrives after the worker was replaced', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;
    const events = createWsCollector();
    hub.subscribeSession(sessionId, events.sink);

    await manager.sendPrompt(sessionId, { text: 'trigger:slow' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');
    await manager.sendPrompt(sessionId, { text: 'queued one' }, 'queue');
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(1);

    const internals = manager as unknown as {
      workers: Map<string, unknown>;
      handlePromptResponse: (worker: unknown, sessionId: string, stopReason: string) => void;
    };
    const staleWorker = internals.workers.get(sessionId)!;

    // The session is recovered while the turn is still in flight, so the worker
    // that owns the turn is replaced.
    await manager.recoverSession(sessionId);

    // The response of the replaced worker arrives late.
    const publishedBefore = events.messages.length;
    internals.handlePromptResponse(staleWorker, sessionId, 'end_turn');

    const staleEvents = events.messages.slice(publishedBefore);
    const after = hub.getSnapshot(sessionId)!;
    // The stale response must not publish anything for the session.
    expect(
      staleEvents.some((m) => m.type === 'session_event' && m.event.type === 'turn_completed'),
    ).toBe(false);
    expect(
      staleEvents.some((m) => m.type === 'session_event' && m.event.type === 'user_message'),
    ).toBe(false);
    // The session must not be left running with a bubble nobody owns.
    expect(after.status).not.toBe('running');
    expect(after.messages.some((m) => m.role === 'user' && m.text === 'queued one')).toBe(false);
  });

  it('clears the queued prompts when the session is recovered', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:slow' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');
    await manager.sendPrompt(sessionId, { text: 'queued one' }, 'queue');
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(1);

    await manager.recoverSession(sessionId);

    const after = hub.getSnapshot(sessionId)!;
    // The new worker will never send the queued message, so the client must not
    // keep listing it.
    expect(after.queuedPrompts).toHaveLength(0);
    expect(after.status).not.toBe('running');
  });

  it('keeps the queue on a prompt error but drops it when the session is reloaded', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:error' });
    await manager.sendPrompt(sessionId, { text: 'queued one' }, 'queue');
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(1);

    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'error');
    // A prompt error must not strand the queue.
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(1);

    // Reloading replaces the worker, and the queue of the old worker is dropped.
    await manager.loadSession(sessionId);
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(0);
  });

  it('interrupts even when the queue is full and keeps every queued message', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    // A permission request keeps the turn in flight until it is answered, so
    // the queue cannot drain while it is being filled.
    await manager.sendPrompt(sessionId, { text: 'trigger:permission' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'awaiting_permission');

    for (let i = 0; i < 20; i += 1) {
      await manager.sendPrompt(sessionId, { text: `queued ${i}` }, 'queue');
    }
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(20);

    // The interrupt is the user's escape hatch: a full queue must not block it.
    const interrupted = await manager.sendPrompt(
      sessionId,
      { text: 'stop and redirect' },
      'interrupt',
    );
    expect(interrupted.messageId).toBeTruthy();

    // The running turn was cancelled and the correction reached the agent.
    await waitFor(
      () => agentTexts(hub.getSnapshot(sessionId)).some((t) => t.includes('stop and redirect')),
      8000,
    );
    const afterInterrupt = hub.getSnapshot(sessionId)!;
    expect(afterInterrupt.messages.some((m) => m.stopReason === 'cancelled')).toBe(true);
    expect(afterInterrupt.error).toBeNull();

    // The correction is the first thing the agent is asked after the
    // cancellation, i.e. it is dispatched before the messages queued earlier.
    const echoes = () =>
      agentTexts(hub.getSnapshot(sessionId)).filter((t) => t.startsWith('Echo(text):'));
    expect(echoes()[0]).toContain('stop and redirect');

    // Nothing that was queued earlier is lost: every queued message is still
    // delivered, in order, after the correction.
    await waitFor(() => echoes().length >= 21, 15000);
    expect(echoes()).toHaveLength(21);
    for (let i = 0; i < 20; i += 1) {
      expect(echoes()[i + 1]).toContain(`queued ${i}`);
    }
  });

  it('keeps an earlier correction when a second interrupt arrives', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    // `trigger:error` keeps the turn in flight for a while, so both
    // interrupts land while the same turn is still running.
    await manager.sendPrompt(sessionId, { text: 'trigger:error' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');

    await manager.sendPrompt(sessionId, { text: 'queued one' }, 'queue');
    await manager.sendPrompt(sessionId, { text: 'first correction' }, 'interrupt');
    await manager.sendPrompt(sessionId, { text: 'second correction' }, 'interrupt');

    // The newest correction goes first, the earlier one right behind it, and
    // the rest of the queue is untouched: no message was dropped.
    const tray = hub.getSnapshot(sessionId)?.queuedPrompts ?? [];
    expect(tray.map((q) => q.text)).toEqual([
      'second correction',
      'first correction',
      'queued one',
    ]);
  });

  it('reports the pending approval when a running turn waits for permission', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:permission' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'awaiting_permission');

    // The turn is still running, but the actionable message is the approval one.
    await expect(manager.sendPrompt(sessionId, { text: 'another' })).rejects.toThrow(
      '当前有待审批的工具请求，请先完成审批后再发送消息',
    );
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

  it('keeps the queued messages when the running turn is stopped', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:slow' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');

    await manager.sendPrompt(sessionId, { text: 'queued one' }, 'queue');
    await manager.sendPrompt(sessionId, { text: 'queued two' }, 'queue');
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(2);

    // The websocket "stop" button.
    await manager.cancel(sessionId);
    await manager.waitForTurn(sessionId);

    const afterStop = hub.getSnapshot(sessionId)!;
    expect(afterStop.messages.some((m) => m.stopReason === 'cancelled')).toBe(true);

    // Stopping the turn does not discard the queue: both messages are still
    // delivered afterwards, in FIFO order.
    const echoes = () =>
      agentTexts(hub.getSnapshot(sessionId)).filter((t) => t.startsWith('Echo(text):'));
    await waitFor(() => echoes().length >= 2, 15000);
    expect(echoes()[0]).toContain('queued one');
    expect(echoes()[1]).toContain('queued two');
  });

  it('refuses to queue more than the 20 pending messages', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    // A permission request keeps the turn in flight until it is answered, so
    // the queue cannot drain while it is being filled.
    await manager.sendPrompt(sessionId, { text: 'trigger:permission' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'awaiting_permission');

    for (let i = 0; i < 20; i += 1) {
      await manager.sendPrompt(sessionId, { text: `queued ${i}` }, 'queue');
    }
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(20);

    await expect(
      manager.sendPrompt(sessionId, { text: 'one too many' }, 'queue'),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      manager.sendPrompt(sessionId, { text: 'one too many' }, 'queue'),
    ).rejects.toThrow('最多排队 20 条消息，请等待当前轮结束');
  });

  it('removes the interrupt override from the tray', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    // The failing turn keeps the prompt in flight long enough for the
    // interrupt to land while the agent is busy.
    await manager.sendPrompt(sessionId, { text: 'trigger:error' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');

    const interrupted = await manager.sendPrompt(
      sessionId,
      { text: 'stop and redirect' },
      'interrupt',
    );
    expect(hub.getSnapshot(sessionId)?.queuedPrompts.map((q) => q.text)).toEqual([
      'stop and redirect',
    ]);

    await manager.removeQueuedPrompt(sessionId, interrupted.messageId);
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(0);
  });

  it('refuses a plain send while an interrupt is still pending', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:error' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');

    await manager.sendPrompt(sessionId, { text: 'correction' }, 'interrupt');
    // The failing turn leaves the correction pending in the one-slot override.
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'error');
    expect(hub.getSnapshot(sessionId)?.queuedPrompts.map((q) => q.text)).toEqual(['correction']);

    // A plain send may not jump ahead of the pending correction.
    await expect(manager.sendPrompt(sessionId, { text: 'jump ahead' })).rejects.toThrow(
      '当前会话有待发送的打断消息，请用「排队发送」或「打断并发送」将其发出',
    );
  });

  it('refuses a plain send while an interrupt is pending on an idle session', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    // White-box on purpose: the override is only reachable through a turn that
    // fails, and the guard must hold for every worker state — including the
    // idle one, where no other rule would reject the send.
    const internals = manager as unknown as {
      workers: Map<string, { nextOverride: unknown }>;
    };
    const worker = internals.workers.get(sessionId)!;
    worker.nextOverride = {
      messageId: 'pending-override',
      text: 'pending correction',
      files: [],
      images: [],
      displayFiles: [],
      displayImages: [],
      enqueuedAt: new Date().toISOString(),
    };

    await expect(manager.sendPrompt(sessionId, { text: 'jump ahead' })).rejects.toThrow(
      '当前会话有待发送的打断消息，请用「排队发送」或「打断并发送」将其发出',
    );
  });

  it('keeps the queue usable while the session is in the error state', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    await manager.sendPrompt(sessionId, { text: 'trigger:error' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'error');

    // A plain send stays refused in the error state...
    await expect(manager.sendPrompt(sessionId, { text: 'plain' })).rejects.toThrow(ConflictError);

    // ...but a queued message is dispatched right away and clears the error.
    await manager.sendPrompt(sessionId, { text: 'after the error' }, 'queue');
    await waitFor(
      () => agentTexts(hub.getSnapshot(sessionId)).some((t) => t.includes('after the error')),
      8000,
    );
    const after = hub.getSnapshot(sessionId)!;
    expect(after.error).toBeNull();
    expect(after.status).not.toBe('error');
  });

  it('delivers a message queued before the failure first once the session recovers', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;

    // The failing turn stays in flight long enough to queue a message behind it.
    await manager.sendPrompt(sessionId, { text: 'trigger:error' });
    await manager.sendPrompt(sessionId, { text: 'queued before the failure' }, 'queue');
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(1);

    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'error', 8000);
    // A prompt error must not strand the queue.
    expect(hub.getSnapshot(sessionId)?.queuedPrompts).toHaveLength(1);

    // A fresh message in the error state recovers the session.
    await manager.sendPrompt(sessionId, { text: 'after the error' }, 'queue');

    // The message that was queued before the failure is delivered first: the
    // queue keeps its FIFO order across the failure.
    const echoes = () =>
      agentTexts(hub.getSnapshot(sessionId)).filter((t) => t.startsWith('Echo(text):'));
    await waitFor(() => echoes().length >= 2, 15000);
    expect(echoes()[0]).toContain('queued before the failure');
    expect(echoes()[1]).toContain('after the error');
  });

  it('keeps the session healthy when the cancel of an interrupt fails', async () => {
    const snap = await manager.createSession({ workspaceId });
    const sessionId = snap.sessionId;
    const events = createWsCollector();
    hub.subscribeSession(sessionId, events.sink);

    await manager.sendPrompt(sessionId, { text: 'trigger:slow' });
    await waitFor(() => (hub.getSnapshot(sessionId)?.status ?? '') === 'running');

    // White-box on purpose: `session/cancel` is a notification, so the agent
    // cannot make the cancellation fail — the adapter's cancel is stubbed.
    const internals = manager as unknown as {
      workers: Map<string, { adapter: { cancel: (id: string) => Promise<void> } }>;
    };
    const worker = internals.workers.get(sessionId)!;
    worker.adapter.cancel = async () => {
      throw new Error('cancel failed');
    };

    await manager.sendPrompt(sessionId, { text: 'stop and redirect' }, 'interrupt');

    // A failed cancel must not flip a healthy-but-busy session into the error
    // state: the error banner has no stop button, so the live turn would be
    // unstoppable.
    const during = hub.getSnapshot(sessionId)!;
    expect(during.status).not.toBe('error');
    expect(during.error).toBeNull();
    expect(hasSessionErrorEvent(events.messages)).toBe(false);

    // The message stays queued and is dispatched when the running turn ends.
    await waitFor(
      () => agentTexts(hub.getSnapshot(sessionId)).some((t) => t.includes('stop and redirect')),
      15000,
    );
    const after = hub.getSnapshot(sessionId)!;
    expect(after.error).toBeNull();
    expect(after.status).not.toBe('error');
  });
});
