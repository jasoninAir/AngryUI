import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ServerWsMessage } from '@agy-acp/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { SessionManager } from '../src/acp/sessionManager.js';
import { ConfigStore, DEFAULT_APP_CONFIG } from '../src/config/configStore.js';
import { DiffArtifactService } from '../src/diff/diffArtifactService.js';
import { createHttpWsGateway, type HttpWsGateway } from '../src/gateway/httpWsGateway.js';
import { SessionEventHub } from '../src/hub/sessionEventHub.js';
import { WorkspaceRegistry } from '../src/workspace/workspaceRegistry.js';

const MOCK_SERVER_PATH = path.resolve(import.meta.dirname, 'mockAcpServer.mjs');

async function openWs(url: string): Promise<{
  ws: WebSocket;
  messages: ServerWsMessage[];
  waitForMsg: (pred: (m: ServerWsMessage) => boolean, timeoutMs?: number) => Promise<ServerWsMessage>;
}> {
  const ws = new WebSocket(url);
  const messages: ServerWsMessage[] = [];
  const waiters: Array<{
    pred: (m: ServerWsMessage) => boolean;
    resolve: (m: ServerWsMessage) => void;
    reject: (err: Error) => void;
  }> = [];

  ws.on('message', (data) => {
    const parsed = JSON.parse(data.toString()) as ServerWsMessage;
    messages.push(parsed);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const w = waiters[i]!;
      if (w.pred(parsed)) {
        waiters.splice(i, 1);
        w.resolve(parsed);
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });

  return {
    ws,
    messages,
    waitForMsg(pred, timeoutMs = 4000) {
      const existing = messages.find(pred);
      if (existing) return Promise.resolve(existing);
      return new Promise<ServerWsMessage>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error('Timed out waiting for WS message'));
        }, timeoutMs);
        waiters.push({
          pred,
          resolve: (m) => {
            clearTimeout(timer);
            resolve(m);
          },
          reject,
        });
      });
    },
  };
}

describe('HttpWsGateway end-to-end (Mock ACP Server)', () => {
  let tmpRoot: string;
  let workspaceDir: string;
  let staticDir: string;
  let brainDir: string;
  let gateway: HttpWsGateway;
  let sessionManager: SessionManager;
  let baseUrl: string;
  let wsUrl: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-acp-gw-test-'));
    workspaceDir = path.join(tmpRoot, 'proj');
    staticDir = path.join(tmpRoot, 'web-dist');
    brainDir = path.join(tmpRoot, 'brain');
    await fs.mkdir(workspaceDir, { recursive: true });
    await fs.mkdir(staticDir, { recursive: true });
    await fs.mkdir(brainDir, { recursive: true });
    await fs.writeFile(path.join(workspaceDir, 'app.ts'), 'export const x = 1;\n', 'utf8');
    await fs.writeFile(path.join(staticDir, 'index.html'), '<!doctype html><html><body>PWA</body></html>', 'utf8');

    const configStore = new ConfigStore(path.join(tmpRoot, 'config.json'));
    const cfg = await configStore.load();
    cfg.allowedRoots = [tmpRoot];
    cfg.agy.binPath = process.execPath;
    await configStore.save(cfg);

    const runtimeConfig = {
      ...DEFAULT_APP_CONFIG,
      allowedRoots: [tmpRoot],
      agy: { binPath: process.execPath, proxyEnv: {} },
      server: { host: '127.0.0.1', port: 0, idleTimeoutMinutes: 30 },
    };

    const workspaceRegistry = new WorkspaceRegistry(configStore, { defaultAllowedRoots: [tmpRoot] });
    const diffArtifactService = new DiffArtifactService({ brainBaseDir: brainDir });
    const hub = new SessionEventHub({ countSteps: true });
    sessionManager = new SessionManager(configStore, workspaceRegistry, hub, {
      runtimeConfig,
      spawnArgs: [MOCK_SERVER_PATH],
      idleCheckIntervalMs: 0,
    });

    gateway = createHttpWsGateway({
      runtimeConfig,
      configStore,
      workspaceRegistry,
      diffArtifactService,
      sessionManager,
      hub,
      globalPromptPath: path.join(tmpRoot, 'gemini', 'GEMINI.md'),
      staticDir,
    });

    const bound = await gateway.listen('127.0.0.1', 0);
    baseUrl = `http://127.0.0.1:${bound.port}`;
    wsUrl = `ws://127.0.0.1:${bound.port}/ws`;
  });

  afterEach(async () => {
    await gateway.close();
    await sessionManager.shutdownAll();
    // A turn that ends writes the session's step count back to the config
    // file, and that write can land while the tree is being removed.
    await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('serves REST endpoints, SPA fallback, and security error codes', async () => {
    const htmlRes = await fetch(`${baseUrl}/some/client/route`);
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain('PWA');

    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; agentInfo: { name: string } };
    expect(health.ok).toBe(true);
    expect(health.agentInfo.name).toBe('Mock ACP Server');

    // Out-of-root workspace rejected with 403
    const badWsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '/tmp' }),
    });
    expect(badWsRes.status).toBe(403);

    // Valid workspace + directory listing + file search
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir, name: 'Proj' }),
    });
    expect(wsRes.status).toBe(201);
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    const filesRes = await fetch(`${baseUrl}/api/workspaces/${workspace.id}/files?q=app`);
    expect(filesRes.status).toBe(200);
    const filesJson = (await filesRes.json()) as { files: Array<{ name: string }> };
    expect(filesJson.files[0]?.name).toBe('app.ts');

    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    expect(sessRes.status).toBe(201);
    const { snapshot } = (await sessRes.json()) as { snapshot: { sessionId: string } };

    // Artifact security & raw image headers
    const artDir = path.join(brainDir, snapshot.sessionId);
    await fs.mkdir(path.join(artDir, '.system_generated'), { recursive: true });
    await fs.writeFile(path.join(artDir, '.system_generated', 'secret.txt'), 'nope');
    await fs.writeFile(path.join(artDir, 'report.md'), '# Report');

    const blockedArt = await fetch(
      `${baseUrl}/api/sessions/${snapshot.sessionId}/artifacts/content?path=.system_generated/secret.txt`,
    );
    expect(blockedArt.status).toBe(403);

    const rawArt = await fetch(
      `${baseUrl}/api/sessions/${snapshot.sessionId}/artifacts/content?path=report.md&raw=1`,
    );
    expect(rawArt.status).toBe(200);
    expect(rawArt.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await rawArt.text()).toBe('# Report');
  });

  it('persists session stars, per-session approval exemptions and session defaults', async () => {
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };
    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    const { snapshot } = (await sessRes.json()) as { snapshot: { sessionId: string } };
    const sid = snapshot.sessionId;

    const starRes = await fetch(`${baseUrl}/api/sessions/${sid}/star`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ starred: true }),
    });
    expect(starRes.status).toBe(200);
    expect(await starRes.json()).toMatchObject({ ok: true, starred: true });

    const skipRes = await fetch(`${baseUrl}/api/sessions/${sid}/skip-permissions`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    expect(skipRes.status).toBe(200);
    expect(await skipRes.json()).toMatchObject({ ok: true, skipPermissions: true });

    const badRes = await fetch(`${baseUrl}/api/sessions/${sid}/star`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ starred: 'yes' }),
    });
    expect(badRes.status).toBe(400);

    const settingsRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionDefaults: { model: 'gemini-4-hydrogen', thought_level: 'high' },
      }),
    });
    expect(settingsRes.status).toBe(200);
    expect(await settingsRes.json()).toMatchObject({
      ok: true,
      sessionDefaults: { model: 'gemini-4-hydrogen', thought_level: 'high' },
    });

    const saved = JSON.parse(await fs.readFile(path.join(tmpRoot, 'config.json'), 'utf8')) as {
      starredSessionIds?: string[];
      skipPermissionsSessionIds?: string[];
      sessionDefaults?: Record<string, string>;
    };
    expect(saved.starredSessionIds).toContain(sid);
    expect(saved.skipPermissionsSessionIds).toContain(sid);
    expect(saved.sessionDefaults).toMatchObject({ model: 'gemini-4-hydrogen' });

    const listRes = await fetch(`${baseUrl}/api/sessions`);
    const listed = (await listRes.json()) as {
      sessions: Array<{ sessionId: string; starred?: boolean; skipPermissions?: boolean }>;
    };
    const item = listed.sessions.find((s) => s.sessionId === sid);
    expect(item?.starred).toBe(true);
    expect(item?.skipPermissions).toBe(true);
  });

  it('stars a workspace and keeps the flag on its session group', async () => {
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    const before = await fetch(`${baseUrl}/api/sessions`);
    const beforeBody = (await before.json()) as {
      groups: Array<{ id: string; starred?: boolean }>;
    };
    expect(beforeBody.groups.find((g) => g.id === workspace.id)?.starred).toBe(false);

    const starRes = await fetch(`${baseUrl}/api/workspaces/${workspace.id}/star`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ starred: true }),
    });
    expect(starRes.status).toBe(200);
    expect(await starRes.json()).toMatchObject({ ok: true, starred: true });

    const badRes = await fetch(`${baseUrl}/api/workspaces/${workspace.id}/star`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ starred: 'yes' }),
    });
    expect(badRes.status).toBe(400);

    const after = await fetch(`${baseUrl}/api/sessions`);
    const afterBody = (await after.json()) as {
      groups: Array<{ id: string; starred?: boolean }>;
    };
    expect(afterBody.groups.find((g) => g.id === workspace.id)?.starred).toBe(true);

    const saved = JSON.parse(await fs.readFile(path.join(tmpRoot, 'config.json'), 'utf8')) as {
      starredWorkspaceIds?: string[];
    };
    expect(saved.starredWorkspaceIds).toContain(workspace.id);
  });

  it('applies a new idle timeout without a restart and counts session steps', async () => {
    const idleRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idleTimeoutMinutes: 90 }),
    });
    expect(idleRes.status).toBe(200);
    expect(await idleRes.json()).toMatchObject({ ok: true, idleTimeoutMinutes: 90 });

    const tooSmall = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idleTimeoutMinutes: 1 }),
    });
    expect(tooSmall.status).toBe(400);

    const notANumber = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idleTimeoutMinutes: '90' }),
    });
    expect(notANumber.status).toBe(400);

    const compactRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoCompactOverride: '250K' }),
    });
    expect(compactRes.status).toBe(200);
    expect(await compactRes.json()).toMatchObject({ ok: true, autoCompactOverride: '250K' });

    const badCompactRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoCompactOverride: 'whenever' }),
    });
    expect(badCompactRes.status).toBe(400);

    // The stored value is used right away, not only after a restart.
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const health = (await healthRes.json()) as { configSummary: { idleTimeoutMinutes: number } };
    expect(health.configSummary.idleTimeoutMinutes).toBe(90);

    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    const { snapshot } = (await sessRes.json()) as { snapshot: { sessionId: string } };
    const sid = snapshot.sessionId;

    const client = await openWs(wsUrl);
    client.ws.send(JSON.stringify({ type: 'subscribe', sessionId: sid }));
    await client.waitForMsg((m) => m.type === 'subscribed' && m.sessionId === sid);
    client.ws.send(JSON.stringify({ type: 'prompt', sessionId: sid, text: 'hello there' }));
    await client.waitForMsg((m) => m.type === 'session_event' && m.event.type === 'turn_completed');
    client.ws.close();

    const listRes = await fetch(`${baseUrl}/api/sessions`);
    const listed = (await listRes.json()) as {
      sessions: Array<{ sessionId: string; stepCount?: number }>;
    };
    const item = listed.sessions.find((s) => s.sessionId === sid);
    expect(item?.stepCount).toBe(1);

    // The count is written to the config file so an unloaded session can show it.
    // The write is asynchronous, and a loaded Windows runner needs more than a
    // second for it to land, so the file is polled for five seconds.
    let saved: { server?: { idleTimeoutMinutes?: number }; sessionStepCounts?: Record<string, number> };
    for (let attempt = 0; attempt < 100; attempt += 1) {
      saved = JSON.parse(await fs.readFile(path.join(tmpRoot, 'config.json'), 'utf8'));
      if (saved.sessionStepCounts?.[sid]) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(saved!.server?.idleTimeoutMinutes).toBe(90);
    expect(saved!.sessionStepCounts?.[sid]).toBe(1);
  });

  it('streams prompts, handles HITL permissions, and replays delta events over WebSocket reconnect', async () => {
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    const { snapshot } = (await sessRes.json()) as { snapshot: { sessionId: string } };
    const sid = snapshot.sessionId;

    const c1 = await openWs(wsUrl);
    c1.ws.send(JSON.stringify({ type: 'subscribe_overview' }));
    c1.ws.send(JSON.stringify({ type: 'subscribe', sessionId: sid }));

    await c1.waitForMsg((m) => m.type === 'subscribed' && m.sessionId === sid);

    c1.ws.send(JSON.stringify({ type: 'prompt', sessionId: sid, text: 'trigger:permission' }));
    const permEv = (await c1.waitForMsg(
      (m) => m.type === 'session_event' && m.event.type === 'permission_request',
    )) as Extract<ServerWsMessage, { type: 'session_event' }>;

    const lastSeqBeforeDrop = permEv.seq;
    const reqId =
      permEv.event.type === 'permission_request' ? permEv.event.permission.requestId : '';

    // Simulate mobile disconnect, approve or keep pending, then reconnect with lastSeq
    c1.ws.close();
    await new Promise((r) => setTimeout(r, 30));

    const c2 = await openWs(wsUrl);
    c2.ws.send(
      JSON.stringify({ type: 'subscribe', sessionId: sid, lastSeq: lastSeqBeforeDrop - 1 }),
    );
    const replayedPerm = await c2.waitForMsg(
      (m) => m.type === 'session_event' && m.event.type === 'permission_request',
    );
    expect(replayedPerm.type).toBe('session_event');

    c2.ws.send(
      JSON.stringify({
        type: 'permission_response',
        sessionId: sid,
        requestId: reqId,
        optionId: 'allow_once',
      }),
    );

    const completed = await c2.waitForMsg(
      (m) => m.type === 'session_event' && m.event.type === 'turn_completed',
    );
    expect(completed.type).toBe('session_event');
    c2.ws.close();
  });

  it('enforces CSWSH Origin checks, JSON Content-Type, and sessionId validation', async () => {
    // 1. Cross-origin WS handshake must be rejected with HTTP 403
    const wsStatus = await new Promise<number>((resolve, reject) => {
      const evilWs = new WebSocket(wsUrl, { origin: 'https://evil.example' });
      evilWs.once('unexpected-response', (_req, res) => {
        evilWs.terminate();
        resolve(res.statusCode ?? 0);
      });
      evilWs.once('open', () => {
        evilWs.close();
        reject(new Error('Cross-origin WebSocket unexpectedly connected'));
      });
      evilWs.once('error', (err) => {
        reject(err);
      });
    });
    expect(wsStatus).toBe(403);

    // 2. Cross-origin POST must be rejected with 403
    const evilPost = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: workspaceDir }),
    });
    expect(evilPost.status).toBe(403);

    // 3. Non-JSON Content-Type POST (form/text CSWSH bypass vector) must be rejected with 400
    const nonJsonPost = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ path: workspaceDir }),
    });
    expect(nonJsonPost.status).toBe(400);

    // 4. Prototype property query names do not crash 500, and invalid sessionId formats return 400
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };
    const protoSidFiles = await fetch(
      `${baseUrl}/api/workspaces/${workspace.id}/files?sessionId=toString`,
    );
    expect(protoSidFiles.status).toBe(200);
    const badSidFiles = await fetch(
      `${baseUrl}/api/workspaces/${workspace.id}/files?sessionId=bad.id`,
    );
    expect(badSidFiles.status).toBe(400);
  });

  it('supports workspace rename/delete-with-archive, session rename/archive, and project tree preview', async () => {
    await fs.mkdir(path.join(workspaceDir, 'sub'), { recursive: true });
    await fs.writeFile(path.join(workspaceDir, 'sub', 'hello.ts'), 'export const hello = 1;\n', 'utf8');
    await fs.mkdir(path.join(workspaceDir, '.system_generated'), { recursive: true });
    await fs.writeFile(path.join(workspaceDir, '.system_generated', 'secret.txt'), 'nope', 'utf8');

    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir, name: 'OrigName' }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string; name: string } };

    // Rename workspace
    const renameWsRes = await fetch(`${baseUrl}/api/workspaces/${workspace.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'NewWorkspaceName' }),
    });
    expect(renameWsRes.status).toBe(200);
    const renamedWs = (await renameWsRes.json()) as { workspace: { name: string } };
    expect(renamedWs.workspace.name).toBe('NewWorkspaceName');

    // Create session & test project directory tree + file preview
    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    const { snapshot } = (await sessRes.json()) as { snapshot: { sessionId: string } };
    const sid = snapshot.sessionId;

    const treeRes = await fetch(`${baseUrl}/api/sessions/${sid}/tree`);
    expect(treeRes.status).toBe(200);
    const treeJson = (await treeRes.json()) as { entries: Array<{ name: string; kind: string }> };
    expect(treeJson.entries.some((e) => e.name === 'sub' && e.kind === 'dir')).toBe(true);
    expect(treeJson.entries.some((e) => e.name === '.system_generated')).toBe(false);

    const fileRes = await fetch(`${baseUrl}/api/sessions/${sid}/file?path=sub/hello.ts`);
    expect(fileRes.status).toBe(200);
    const fileJson = (await fileRes.json()) as { content: string };
    expect(fileJson.content).toContain('export const hello = 1;');

    const blockedFileRes = await fetch(
      `${baseUrl}/api/sessions/${sid}/file?path=.system_generated/secret.txt`,
    );
    expect(blockedFileRes.status).toBe(403);

    // Bind catalog session to workspace, rename it, archive & unarchive it
    const bindRes = await fetch(`${baseUrl}/api/sessions/hist-valid/workspace`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    expect(bindRes.status).toBe(200);

    const renameSessRes = await fetch(`${baseUrl}/api/sessions/hist-valid/title`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Renamed Session' }),
    });
    expect(renameSessRes.status).toBe(200);

    const archiveRes = await fetch(`${baseUrl}/api/sessions/hist-valid/archive`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: true }),
    });
    expect(archiveRes.status).toBe(200);

    const sessionsAfterArchive = (await (await fetch(`${baseUrl}/api/sessions`)).json()) as {
      sessions: Array<{ sessionId: string; archived?: boolean; title: string }>;
    };
    const archivedItem = sessionsAfterArchive.sessions.find((s) => s.sessionId === 'hist-valid');
    expect(archivedItem?.archived).toBe(true);
    expect(archivedItem?.title).toBe('Renamed Session');

    const unarchiveRes = await fetch(`${baseUrl}/api/sessions/hist-valid/archive`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: false }),
    });
    expect(unarchiveRes.status).toBe(200);

    // Delete workspace removes workspace and archives all associated sessions without deleting disk files
    const delWsRes = await fetch(`${baseUrl}/api/workspaces/${workspace.id}`, {
      method: 'DELETE',
    });
    expect(delWsRes.status).toBe(200);
    const delWsJson = (await delWsRes.json()) as { ok: boolean; archivedSessionIds: string[] };
    expect(delWsJson.ok).toBe(true);
    expect(delWsJson.archivedSessionIds).toContain(sid);
    expect(delWsJson.archivedSessionIds).toContain('hist-valid');
    expect(await fs.readFile(path.join(workspaceDir, 'sub', 'hello.ts'), 'utf8')).toContain(
      'export const hello = 1;',
    );
  });

  it('writes workspace files and artifacts, rejecting stale writes and traversal', async () => {
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    const { snapshot } = (await sessRes.json()) as { snapshot: { sessionId: string } };
    const sid = snapshot.sessionId;

    const previewRes = await fetch(`${baseUrl}/api/sessions/${sid}/file?path=app.ts`);
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as { content: string; hash: string };
    expect(preview.hash).toBeTruthy();

    // A write with the hash the client last read succeeds and hits the disk.
    const putRes = await fetch(`${baseUrl}/api/sessions/${sid}/file?path=app.ts`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'export const x = 2;\n', baseHash: preview.hash }),
    });
    expect(putRes.status).toBe(200);
    const written = (await putRes.json()) as { size: number; hash: string };
    expect(written.size).toBe(20);
    expect(await fs.readFile(path.join(workspaceDir, 'app.ts'), 'utf8')).toBe(
      'export const x = 2;\n',
    );

    // Replaying the now stale hash is rejected with 409 and the file is kept.
    const staleRes = await fetch(`${baseUrl}/api/sessions/${sid}/file?path=app.ts`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'clobber\n', baseHash: preview.hash }),
    });
    expect(staleRes.status).toBe(409);
    expect((await staleRes.json()) as { code: string }).toMatchObject({ code: 'CONFLICT' });
    expect(await fs.readFile(path.join(workspaceDir, 'app.ts'), 'utf8')).toBe(
      'export const x = 2;\n',
    );

    // Escaping the workspace root is refused.
    const escapeRes = await fetch(`${baseUrl}/api/sessions/${sid}/file?path=../escape.txt`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'nope' }),
    });
    expect(escapeRes.status).toBe(403);

    // Artifacts support the same write flow.
    const artDir = path.join(brainDir, sid);
    await fs.mkdir(artDir, { recursive: true });
    await fs.writeFile(path.join(artDir, 'report.md'), '# Report');

    const artPut = await fetch(`${baseUrl}/api/sessions/${sid}/artifacts/content?path=report.md`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '# Updated\n' }),
    });
    expect(artPut.status).toBe(200);
    expect(await fs.readFile(path.join(artDir, 'report.md'), 'utf8')).toBe('# Updated\n');

    const artEscape = await fetch(
      `${baseUrl}/api/sessions/${sid}/artifacts/content?path=../escape.txt`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'nope' }),
      },
    );
    expect(artEscape.status).toBe(403);
  });

  it('accepts prompt modes and queue operations over the websocket', async () => {
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    const { snapshot } = (await sessRes.json()) as { snapshot: { sessionId: string } };
    const sid = snapshot.sessionId;

    const c = await openWs(wsUrl);
    c.ws.send(JSON.stringify({ type: 'subscribe', sessionId: sid }));
    await c.waitForMsg((m) => m.type === 'subscribed' && m.sessionId === sid);

    // A permission request keeps the agent busy, so the session stays in flight.
    c.ws.send(JSON.stringify({ type: 'prompt', sessionId: sid, text: 'trigger:permission' }));
    await c.waitForMsg(
      (m) => m.type === 'session_event' && m.event.type === 'permission_request',
    );

    c.ws.send(
      JSON.stringify({ type: 'prompt', sessionId: sid, text: 'queued note', mode: 'queue' }),
    );
    const queued = (await c.waitForMsg(
      (m) =>
        m.type === 'session_event' &&
        m.event.type === 'queue_updated' &&
        m.event.prompts.length === 1,
    )) as Extract<ServerWsMessage, { type: 'session_event' }>;
    expect(queued.type === 'session_event' && queued.event.type === 'queue_updated' &&
      queued.event.prompts[0]?.text).toBe('queued note');

    c.ws.send(JSON.stringify({ type: 'queue_clear', sessionId: sid }));
    await c.waitForMsg(
      (m) =>
        m.type === 'session_event' && m.event.type === 'queue_updated' && m.event.prompts.length === 0,
    );

    c.ws.send(
      JSON.stringify({ type: 'prompt', sessionId: sid, text: 'bad mode', mode: 'nonsense' }),
    );
    const err = await c.waitForMsg((m) => m.type === 'error');
    expect(err.type === 'error' && err.code).toBe('VALIDATION_ERROR');

    c.ws.close();
  });

  it('removes a single queued prompt over the websocket', async () => {
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    const { snapshot } = (await sessRes.json()) as { snapshot: { sessionId: string } };
    const sid = snapshot.sessionId;

    const c = await openWs(wsUrl);
    c.ws.send(JSON.stringify({ type: 'subscribe', sessionId: sid }));
    await c.waitForMsg((m) => m.type === 'subscribed' && m.sessionId === sid);

    c.ws.send(JSON.stringify({ type: 'prompt', sessionId: sid, text: 'trigger:permission' }));
    await c.waitForMsg(
      (m) => m.type === 'session_event' && m.event.type === 'permission_request',
    );

    c.ws.send(
      JSON.stringify({ type: 'prompt', sessionId: sid, text: 'queued note 1', mode: 'queue' }),
    );
    c.ws.send(
      JSON.stringify({ type: 'prompt', sessionId: sid, text: 'queued note 2', mode: 'queue' }),
    );
    const queued = (await c.waitForMsg(
      (m) =>
        m.type === 'session_event' &&
        m.event.type === 'queue_updated' &&
        m.event.prompts.length === 2,
    )) as Extract<ServerWsMessage, { type: 'session_event' }>;
    expect(
      queued.event.type === 'queue_updated' && queued.event.prompts.map((p) => p.text),
    ).toEqual(['queued note 1', 'queued note 2']);
    const messageId =
      queued.event.type === 'queue_updated' ? queued.event.prompts[0]?.messageId : undefined;
    if (!messageId) throw new Error('queued prompt is missing a messageId');

    c.ws.send(JSON.stringify({ type: 'queue_remove', sessionId: sid, messageId }));
    const removed = (await c.waitForMsg(
      (m) =>
        m.type === 'session_event' &&
        m.event.type === 'queue_updated' &&
        m.event.prompts.length === 1 &&
        m.event.prompts[0]?.text === 'queued note 2',
    )) as Extract<ServerWsMessage, { type: 'session_event' }>;
    // Only the requested message is removed: the other one survives.
    expect(
      removed.event.type === 'queue_updated' && removed.event.prompts.map((p) => p.text),
    ).toEqual(['queued note 2']);

    // A queue_remove without a messageId is rejected before it reaches the session.
    c.ws.send(JSON.stringify({ type: 'queue_remove', sessionId: sid }));
    const err = await c.waitForMsg((m) => m.type === 'error');
    expect(err.type === 'error' && err.code).toBe('VALIDATION_ERROR');

    c.ws.close();
  });

  it('reads, creates, and updates the global prompt and project prompt files', async () => {
    // Real-world case: ~/.gemini already exists, while GEMINI.md has not been created yet.
    await fs.mkdir(path.join(tmpRoot, 'gemini'), { recursive: true });
    const initial = await fetch(`${baseUrl}/api/prompts/global`);
    expect(initial.status).toBe(200);
    expect(await initial.json()).toMatchObject({ exists: false, content: '', hash: '' });

    const created = await fetch(`${baseUrl}/api/prompts/global`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '# Global Rules\nBe concise.' }),
    });
    expect(created.status).toBe(200);
    const createdJson = (await created.json()) as { exists: boolean; hash: string };
    expect(createdJson.exists).toBe(true);
    expect(createdJson.hash.length).toBeGreaterThan(0);

    const stale = await fetch(`${baseUrl}/api/prompts/global`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'overwrite', baseHash: 'deadbeef' }),
    });
    expect(stale.status).toBe(409);

    const updated = await fetch(`${baseUrl}/api/prompts/global`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '# Global Rules\nUpdated.', baseHash: createdJson.hash }),
    });
    expect(updated.status).toBe(200);
    expect(await (await fetch(`${baseUrl}/api/prompts/global`)).json()).toMatchObject({
      exists: true,
      content: '# Global Rules\nUpdated.',
    });

    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir, name: 'proj' }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };
    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    const { snapshot } = (await sessRes.json()) as { snapshot: { sessionId: string } };

    const createAgentsRes = await fetch(
      `${baseUrl}/api/sessions/${snapshot.sessionId}/file?path=AGENTS.md`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '# Project Agents\n', createIfMissing: true }),
      },
    );
    expect(createAgentsRes.status).toBe(200);
  });

  it('serves binary assets and refuses everything else', async () => {
    const extraDir = path.join(tmpRoot, 'extra');
    await fs.mkdir(extraDir, { recursive: true });
    await fs.writeFile(path.join(workspaceDir, 'doc.pdf'), '%PDF-1.7\nfake', 'utf8');
    await fs.writeFile(path.join(workspaceDir, 'pic.png'), 'not-really-a-png', 'utf8');
    await fs.writeFile(path.join(extraDir, 'other.pdf'), '%PDF-1.7\nother', 'utf8');
    await fs.writeFile(path.join(workspaceDir, 'notes.txt'), 'plain', 'utf8');

    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: workspaceDir, name: 'Proj' }),
    });
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: workspace.id,
        additionalDirectories: [extraDir],
      }),
    });
    const { snapshot } = (await sessRes.json()) as { snapshot: { sessionId: string } };
    const sid = snapshot.sessionId;
    const asset = (query: string) => fetch(`${baseUrl}/api/sessions/${sid}/asset?${query}`);

    const pdfRes = await asset('path=doc.pdf');
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('Content-Type')).toBe('application/pdf');
    expect(pdfRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await pdfRes.text()).toBe('%PDF-1.7\nfake');

    const pngRes = await asset('path=pic.png');
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get('Content-Type')).toBe('image/png');

    // The second root is addressed by its own index.
    const otherRes = await asset('path=other.pdf&rootIndex=1');
    expect(otherRes.status).toBe(200);
    expect(await otherRes.text()).toBe('%PDF-1.7\nother');

    // A file that is not a previewable binary type is refused.
    expect((await asset('path=notes.txt')).status).toBe(400);
    // A path outside the roots is refused.
    expect((await asset('path=../other.pdf')).status).toBe(403);
    // A missing file is a 404, not a 200 with an empty body.
    expect((await asset('path=missing.pdf')).status).toBe(404);
    // An out-of-range root index is refused.
    expect((await asset('path=doc.pdf&rootIndex=9')).status).toBe(400);
  });
});
