import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import type * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdaptorServer } from '@hono/node-server';
import type {
  AppConfig,
  ClientWsMessage,
  PromptMode,
  ServerWsMessage,
} from '@agy-acp/shared';
import { PROMPT_MODES, assetMimeTypeForFileName } from '@agy-acp/shared';
import {
  MAX_IDLE_TIMEOUT_MINUTES,
  MIN_IDLE_TIMEOUT_MINUTES,
  parseAutoCompactOverride,
} from '@agy-acp/shared';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { type WebSocket, WebSocketServer } from 'ws';
import type { SessionManager } from '../acp/sessionManager.js';
import type { ConfigStore } from '../config/configStore.js';
import type { DiffArtifactService } from '../diff/diffArtifactService.js';
import { AppError, NotFoundError, SecurityError, ValidationError } from '../errors.js';
import { type SessionEventHub, tailSnapshot, type WsClientSink } from '../hub/sessionEventHub.js';
import type { QuotaService } from '../quota/quotaService.js';
import { McpRegistry } from '../mcp/mcpRegistry.js';
import { SkillRegistry } from '../skills/skillRegistry.js';
import {
  assertPathWithinRoots,
  hashContent,
  readSafeBinaryFile,
  readSafeTextFile,
  validateSessionId,
  writeSafeTextFile,
} from '../security/pathGuard.js';
import type { WorkspaceRegistry } from '../workspace/workspaceRegistry.js';
import { hasSystemGeneratedSegment } from '../workspace/workspaceRegistry.js';

export interface HttpWsGatewayDeps {
  runtimeConfig: AppConfig;
  configStore: ConfigStore;
  workspaceRegistry: WorkspaceRegistry;
  diffArtifactService: DiffArtifactService;
  sessionManager: SessionManager;
  hub: SessionEventHub;
  quotaService?: QuotaService;
  /** Optional: a registry is created from workspaceRegistry when absent. */
  skillRegistry?: SkillRegistry;
  /** Optional: the MCP servers of the CLI config; read-only. */
  mcpRegistry?: McpRegistry;
  /** Optional: override for `~/.gemini/GEMINI.md` in tests. */
  globalPromptPath?: string;
  staticDir?: string;
}

export interface HttpWsGateway {
  app: Hono;
  server: http.Server;
  wss: WebSocketServer;
  listen(host?: string, port?: number): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

const STATIC_MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseClientWsMessage(raw: string): ClientWsMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError('Invalid JSON WebSocket frame');
  }
  if (!isObject(parsed) || typeof parsed.type !== 'string') {
    throw new ValidationError('WebSocket message must be an object with a string type');
  }

  switch (parsed.type) {
    case 'subscribe_overview':
      return { type: 'subscribe_overview' };

    case 'subscribe': {
      if (typeof parsed.sessionId !== 'string' || !parsed.sessionId) {
        throw new ValidationError('subscribe requires sessionId');
      }
      const lastSeq =
        parsed.lastSeq === undefined
          ? undefined
          : typeof parsed.lastSeq === 'number' && Number.isInteger(parsed.lastSeq)
            ? parsed.lastSeq
            : (() => {
                throw new ValidationError('subscribe.lastSeq must be an integer');
              })();
      const epoch =
        parsed.epoch === undefined
          ? undefined
          : typeof parsed.epoch === 'string'
            ? parsed.epoch
            : (() => {
                throw new ValidationError('subscribe.epoch must be a string');
              })();
      return { type: 'subscribe', sessionId: parsed.sessionId, lastSeq, epoch };
    }

    case 'unsubscribe': {
      if (typeof parsed.sessionId !== 'string' || !parsed.sessionId) {
        throw new ValidationError('unsubscribe requires sessionId');
      }
      return { type: 'unsubscribe', sessionId: parsed.sessionId };
    }

    case 'prompt': {
      if (typeof parsed.sessionId !== 'string' || !parsed.sessionId) {
        throw new ValidationError('prompt requires sessionId');
      }
      if (typeof parsed.text !== 'string') {
        throw new ValidationError('prompt requires text string');
      }
      const files = Array.isArray(parsed.files)
        ? parsed.files.filter((f): f is string => typeof f === 'string')
        : undefined;
      const images = Array.isArray(parsed.images)
        ? parsed.images
            .filter(isObject)
            .filter(
              (img): img is { mimeType: string; data: string; name?: string } =>
                typeof img.mimeType === 'string' && typeof img.data === 'string',
            )
            .map((img) => ({
              mimeType: img.mimeType,
              data: img.data,
              name: typeof img.name === 'string' ? img.name : undefined,
            }))
        : undefined;
      let mode: PromptMode | undefined;
      if (parsed.mode !== undefined) {
        if (!(PROMPT_MODES as readonly string[]).includes(parsed.mode as string)) {
          throw new ValidationError(`Unsupported prompt mode: ${String(parsed.mode)}`);
        }
        mode = parsed.mode as PromptMode;
      }
      return {
        type: 'prompt',
        sessionId: parsed.sessionId,
        text: parsed.text,
        files,
        images,
        ...(mode ? { mode } : {}),
      };
    }

    case 'permission_response': {
      if (
        typeof parsed.sessionId !== 'string' ||
        typeof parsed.requestId !== 'string' ||
        typeof parsed.optionId !== 'string'
      ) {
        throw new ValidationError(
          'permission_response requires sessionId, requestId, and optionId',
        );
      }
      return {
        type: 'permission_response',
        sessionId: parsed.sessionId,
        requestId: parsed.requestId,
        optionId: parsed.optionId,
      };
    }

    case 'set_config': {
      if (
        typeof parsed.sessionId !== 'string' ||
        typeof parsed.configId !== 'string' ||
        typeof parsed.value !== 'string'
      ) {
        throw new ValidationError('set_config requires sessionId, configId, and value');
      }
      return {
        type: 'set_config',
        sessionId: parsed.sessionId,
        configId: parsed.configId,
        value: parsed.value,
      };
    }

    case 'cancel': {
      if (typeof parsed.sessionId !== 'string' || !parsed.sessionId) {
        throw new ValidationError('cancel requires sessionId');
      }
      return { type: 'cancel', sessionId: parsed.sessionId };
    }

    case 'queue_remove': {
      if (typeof parsed.sessionId !== 'string' || !parsed.sessionId) {
        throw new ValidationError('queue_remove requires sessionId');
      }
      if (typeof parsed.messageId !== 'string' || !parsed.messageId) {
        throw new ValidationError('queue_remove requires messageId');
      }
      return { type: 'queue_remove', sessionId: parsed.sessionId, messageId: parsed.messageId };
    }

    case 'queue_clear': {
      if (typeof parsed.sessionId !== 'string' || !parsed.sessionId) {
        throw new ValidationError('queue_clear requires sessionId');
      }
      return { type: 'queue_clear', sessionId: parsed.sessionId };
    }

    default:
      throw new ValidationError(`Unsupported WebSocket message type: ${parsed.type}`);
  }
}

function isAllowedBrowserOrigin(
  origin: string | undefined,
  host: string | undefined,
  secFetchSite: string | undefined,
): boolean {
  if (secFetchSite && secFetchSite.toLowerCase() === 'cross-site') {
    return false;
  }
  if (!origin) {
    return true;
  }
  if (!host) {
    return false;
  }
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function hasJsonContentType(contentType: string | undefined): boolean {
  if (!contentType) return false;
  return contentType.toLowerCase().split(';')[0]?.trim() === 'application/json';
}

async function readJsonBody<T extends Record<string, unknown>>(req: {
  header(name: string): string | undefined;
  json(): Promise<unknown>;
}): Promise<T> {
  if (!hasJsonContentType(req.header('content-type'))) {
    throw new ValidationError('Content-Type must be application/json');
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ValidationError('Invalid JSON request body');
  }
  if (!isObject(body)) {
    throw new ValidationError('Request body must be a JSON object');
  }
  return body as T;
}

async function readOptionalJsonBody<T extends Record<string, unknown>>(req: {
  header(name: string): string | undefined;
  text(): Promise<string>;
}): Promise<T | null> {
  const raw = await req.text();
  if (!raw.trim()) return null;
  if (!hasJsonContentType(req.header('content-type'))) {
    throw new ValidationError('Content-Type must be application/json');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError('Invalid JSON request body');
  }
  if (!isObject(parsed)) {
    throw new ValidationError('Request body must be a JSON object');
  }
  return parsed as T;
}

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * Finds the built web bundle that belongs to this server.
 *
 * The server runs from the sources in development, from the bundled file in
 * a release and from an installed package on a user's machine, so the depth
 * of the module that asks for it is not the same in all three. The bundle is
 * found by looking for it instead of by counting directories.
 */
function findWebBundle(): string | undefined {
  let dir = CURRENT_DIR;
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(dir, 'packages', 'web', 'dist');
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}
const PWA_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

/** Creates the Hono HTTP server, WebSocket gateway on `/ws`, and static PWA host. */
export function createHttpWsGateway(deps: HttpWsGatewayDeps): HttpWsGateway {
  const app = new Hono();
  app.use('*', compress());
  const skillRegistry = deps.skillRegistry ?? new SkillRegistry(deps.workspaceRegistry);
  const mcpRegistry = deps.mcpRegistry ?? new McpRegistry();
  const staticDir = deps.staticDir ?? findWebBundle();

  app.onError((err, c) => {
    if (err instanceof AppError) {
      return c.json(
        { error: err.message, code: err.code },
        err.statusCode as 400 | 403 | 404 | 409 | 413,
      );
    }
    console.error('[HttpWsGateway] Unexpected HTTP error:', err);
    return c.json({ error: 'Internal server error', code: 'INTERNAL_ERROR' }, 500);
  });

  app.use(
    '/api/*',
    bodyLimit({
      // Coarse transport guard only; the real size caps live in the services
      // (256 KB workspace files, 2 MB artifacts). The slack covers JSON escaping
      // of a full-size text payload.
      maxSize: 16 * 1024 * 1024,
      onError: (c) => c.json({ error: 'Request body too large', code: 'FILE_TOO_LARGE' }, 413),
    }),
  );

  app.use('/api/*', async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
      const ok = isAllowedBrowserOrigin(
        c.req.header('origin'),
        c.req.header('host'),
        c.req.header('sec-fetch-site'),
      );
      if (!ok) {
        throw new SecurityError('Cross-origin state-changing request rejected');
      }
    }
    await next();
  });

  // 1. Health
  app.get('/api/health', async (c) => {
    const health = await deps.sessionManager.probeHealth();
    return c.json(health);
  });

  // 1b. Account quota (Antigravity account API, cached server-side)
  app.get('/api/quota', async (c) => {
    if (!deps.quotaService) {
      return c.json({
        available: false,
        reason: 'not_configured',
        message: '额度查询未启用',
        groups: [],
        updatedAt: null,
      });
    }
    const force = c.req.query('refresh') === '1';
    return c.json(await deps.quotaService.getSnapshot({ force }));
  });

  // 2. Workspaces CRUD
  app.get('/api/workspaces', async (c) => {
    const workspaces = await deps.workspaceRegistry.listWorkspaces();
    return c.json({ workspaces, homeDir: os.homedir() });
  });

  // Skills: ACP only reports which commands an agent exposes, so the console
  // manages the skill directories on disk (park a skill by renaming it).
  // The MCP servers the agent loads by itself. The console only shows them:
  // supplying them again on session/new would start a second copy.
  app.get('/api/mcp', async (c) => {
    return c.json(await mcpRegistry.list());
  });

  const globalPromptPath =
    deps.globalPromptPath ?? path.join(os.homedir(), '.gemini', 'config', 'GEMINI.md');
  const globalPromptRoot = path.dirname(globalPromptPath);

  app.get('/api/prompts/global', async (c) => {
    try {
      const realRoot = await fs.realpath(globalPromptRoot);
      const read = await readSafeTextFile(globalPromptPath, [realRoot], 256 * 1024);
      return c.json({
        path: globalPromptPath,
        exists: true,
        content: read.content,
        size: read.size,
        hash: hashContent(read.content),
      });
    } catch (err) {
      if (err instanceof NotFoundError || (err as NodeJS.ErrnoException).code === 'ENOENT') {
        return c.json({
          path: globalPromptPath,
          exists: false,
          content: '',
          size: 0,
          hash: '',
        });
      }
      throw err;
    }
  });

  app.put('/api/prompts/global', async (c) => {
    const body = await readJsonBody<{ content?: unknown; baseHash?: unknown }>(c.req);
    if (typeof body.content !== 'string') {
      throw new ValidationError('Body field "content" must be a string');
    }
    if (body.baseHash !== undefined && typeof body.baseHash !== 'string') {
      throw new ValidationError('Body field "baseHash" must be a string');
    }
    const baseHash = body.baseHash && body.baseHash.length > 0 ? body.baseHash : undefined;
    if (!baseHash) {
      await fs.mkdir(globalPromptRoot, { recursive: true });
    }
    const realRoot = await fs.realpath(globalPromptRoot);
    const written = await writeSafeTextFile(globalPromptPath, [realRoot], body.content, {
      maxBytes: 256 * 1024,
      baseHash,
      preserveLineEnding: true,
      createIfMissing: !baseHash,
    });
    return c.json({
      path: globalPromptPath,
      exists: true,
      content: body.content,
      size: written.size,
      hash: written.hash,
    });
  });

  app.get('/api/skills', async (c) => {
    const workspaceId = c.req.query('workspaceId') || undefined;
    const skills = await skillRegistry.list(workspaceId);
    return c.json({ skills });
  });

  app.post('/api/skills/toggle', async (c) => {
    const body = await readJsonBody<{
      path?: unknown;
      enabled?: unknown;
      workspaceId?: unknown;
    }>(c.req);
    if (typeof body.path !== 'string') {
      throw new ValidationError('path must be a string');
    }
    const skill = await skillRegistry.setEnabled(
      body.path,
      body.enabled !== false,
      typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
    );
    return c.json({ skill });
  });

  app.post('/api/workspaces', async (c) => {
    const body = await readJsonBody<{ path?: unknown; name?: unknown }>(c.req);
    if (typeof body.path !== 'string') {
      throw new ValidationError('path must be a string');
    }
    const workspace = await deps.workspaceRegistry.addWorkspace({
      path: body.path,
      name: typeof body.name === 'string' ? body.name : undefined,
    });
    return c.json({ workspace }, 201);
  });

  app.patch('/api/workspaces/:id', async (c) => {
    const body = await readJsonBody<{ name?: unknown }>(c.req);
    if (typeof body.name !== 'string') {
      throw new ValidationError('name must be a string');
    }
    const workspace = await deps.workspaceRegistry.renameWorkspace(c.req.param('id'), body.name);
    return c.json({ workspace });
  });

  app.patch('/api/workspaces/:id/star', async (c) => {
    const body = await readJsonBody<{ starred?: unknown }>(c.req);
    if (typeof body.starred !== 'boolean') {
      throw new ValidationError('starred must be a boolean');
    }
    await deps.workspaceRegistry.setWorkspaceStarred(c.req.param('id'), body.starred);
    return c.json({ ok: true, starred: body.starred });
  });

  app.delete('/api/workspaces/:id', async (c) => {
    const res = await deps.sessionManager.deleteWorkspaceAndArchiveSessions(c.req.param('id'));
    return c.json({ ok: true, archivedSessionIds: res.archivedSessionIds });
  });

  // 3. Local filesystem directory picker & @ file search
  app.get('/api/fs/dirs', async (c) => {
    const dirPath = c.req.query('path');
    const result = await deps.workspaceRegistry.listSubdirectories(dirPath);
    return c.json(result);
  });

  app.get('/api/workspaces/:id/files', async (c) => {
    const ws = await deps.workspaceRegistry.getWorkspace(c.req.param('id'));
    const q = c.req.query('q') ?? '';
    const sessionId = c.req.query('sessionId');
    let roots = [ws.path];
    if (sessionId) {
      validateSessionId(sessionId);
      const extras = await deps.workspaceRegistry.getSessionAdditionalDirs(sessionId);
      roots = [ws.path, ...extras];
    }
    const res = await deps.workspaceRegistry.searchFiles(roots, q, 30);
    return c.json(res);
  });

  app.get('/api/sessions/:id/files', async (c) => {
    const q = c.req.query('q') ?? '';
    const roots = await deps.sessionManager.getSessionRoots(c.req.param('id'));
    const res = await deps.workspaceRegistry.searchFiles(roots, q, 30);
    return c.json(res);
  });

  // 4. Sessions lifecycle
  app.get('/api/sessions', async (c) => {
    const listed = await deps.sessionManager.listSessions();
    return c.json(listed);
  });

  app.post('/api/sessions', async (c) => {
    const body = await readJsonBody<{
      workspaceId?: unknown;
      additionalDirectories?: unknown;
    }>(c.req);
    if (typeof body.workspaceId !== 'string' || !body.workspaceId) {
      throw new ValidationError('workspaceId is required');
    }
    const additionalDirectories = Array.isArray(body.additionalDirectories)
      ? body.additionalDirectories.filter((d): d is string => typeof d === 'string')
      : undefined;
    const snapshot = await deps.sessionManager.createSession({
      workspaceId: body.workspaceId,
      additionalDirectories,
    });
    return c.json({ snapshot }, 201);
  });

  app.post('/api/sessions/:id/load', async (c) => {
    const body = await readOptionalJsonBody<{ workspaceId?: unknown }>(c.req);
    const workspaceId =
      body && typeof body.workspaceId === 'string' ? body.workspaceId : undefined;
    const snapshot = await deps.sessionManager.loadSession(c.req.param('id'), workspaceId);
    const full = c.req.query('full') === '1';
    return c.json({ snapshot: full ? snapshot : tailSnapshot(snapshot) });
  });

  app.get('/api/sessions/:id/messages', async (c) => {
    const sessionId = c.req.param('id');
    validateSessionId(sessionId);
    const beforeId = c.req.query('beforeId') || undefined;
    const rawLimit = Number(c.req.query('limit') ?? 40);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 40;
    return c.json(deps.hub.getEarlierMessages(sessionId, beforeId, limit));
  });

  app.post('/api/sessions/:id/close', async (c) => {
    await deps.sessionManager.closeSession(c.req.param('id'));
    return c.json({ ok: true });
  });

  app.post('/api/sessions/:id/recover', async (c) => {
    const snapshot = await deps.sessionManager.recoverSession(c.req.param('id'));
    return c.json({ snapshot });
  });

  app.patch('/api/sessions/:id/workspace', async (c) => {
    const body = await readJsonBody<{ workspaceId?: unknown }>(c.req);
    if (typeof body.workspaceId !== 'string' || !body.workspaceId) {
      throw new ValidationError('workspaceId is required');
    }
    await deps.sessionManager.bindSessionWorkspace(c.req.param('id'), body.workspaceId);
    return c.json({ ok: true });
  });

  app.patch('/api/sessions/:id/directories', async (c) => {
    const body = await readJsonBody<{ additionalDirectories?: unknown }>(c.req);
    if (!Array.isArray(body.additionalDirectories)) {
      throw new ValidationError('additionalDirectories must be an array of strings');
    }
    const dirs = body.additionalDirectories.filter((d): d is string => typeof d === 'string');
    const snapshot = await deps.sessionManager.updateAdditionalDirectories(c.req.param('id'), dirs);
    return c.json({
      snapshot,
      additionalDirectories: await deps.workspaceRegistry.getSessionAdditionalDirs(c.req.param('id')),
    });
  });

  app.patch('/api/sessions/:id/title', async (c) => {
    const body = await readJsonBody<{ title?: unknown }>(c.req);
    if (typeof body.title !== 'string') {
      throw new ValidationError('title must be a string');
    }
    const title = await deps.sessionManager.renameSession(c.req.param('id'), body.title);
    return c.json({ ok: true, title });
  });

  app.patch('/api/sessions/:id/archive', async (c) => {
    const body = await readJsonBody<{ archived?: unknown }>(c.req);
    if (typeof body.archived !== 'boolean') {
      throw new ValidationError('archived must be a boolean');
    }
    await deps.sessionManager.setSessionArchived(c.req.param('id'), body.archived);
    return c.json({ ok: true, archived: body.archived });
  });

  app.patch('/api/sessions/:id/skip-permissions', async (c) => {
    const body = await readJsonBody<{ enabled?: unknown }>(c.req);
    if (typeof body.enabled !== 'boolean') {
      throw new ValidationError('enabled must be a boolean');
    }
    await deps.sessionManager.setSessionSkipPermissions(c.req.param('id'), body.enabled);
    return c.json({ ok: true, skipPermissions: body.enabled });
  });

  app.patch('/api/sessions/:id/star', async (c) => {
    const body = await readJsonBody<{ starred?: unknown }>(c.req);
    if (typeof body.starred !== 'boolean') {
      throw new ValidationError('starred must be a boolean');
    }
    await deps.sessionManager.setSessionStarred(c.req.param('id'), body.starred);
    return c.json({ ok: true, starred: body.starred });
  });

  // Runtime settings the web console can toggle without restarting the server.
  app.patch('/api/settings', async (c) => {
    const body = await readJsonBody<{
      dangerouslySkipPermissions?: unknown;
      sessionDefaults?: unknown;
      idleTimeoutMinutes?: unknown;
      autoCompactOverride?: unknown;
    }>(c.req);
    if (
      body.dangerouslySkipPermissions === undefined &&
      body.sessionDefaults === undefined &&
      body.idleTimeoutMinutes === undefined &&
      body.autoCompactOverride === undefined
    ) {
      throw new ValidationError('nothing to update');
    }
    if (
      body.dangerouslySkipPermissions !== undefined &&
      typeof body.dangerouslySkipPermissions !== 'boolean'
    ) {
      throw new ValidationError('dangerouslySkipPermissions must be a boolean');
    }
    let idleTimeoutMinutes: number | undefined;
    if (body.idleTimeoutMinutes !== undefined) {
      if (
        typeof body.idleTimeoutMinutes !== 'number' ||
        !Number.isInteger(body.idleTimeoutMinutes) ||
        body.idleTimeoutMinutes < MIN_IDLE_TIMEOUT_MINUTES ||
        body.idleTimeoutMinutes > MAX_IDLE_TIMEOUT_MINUTES
      ) {
        throw new ValidationError(
          `idleTimeoutMinutes must be an integer between ${MIN_IDLE_TIMEOUT_MINUTES} and ${MAX_IDLE_TIMEOUT_MINUTES}`,
        );
      }
      idleTimeoutMinutes = body.idleTimeoutMinutes;
    }
    let autoCompactOverride: string | undefined;
    if (body.autoCompactOverride !== undefined) {
      if (typeof body.autoCompactOverride !== 'string') {
        throw new ValidationError('autoCompactOverride must be a string');
      }
      const parsed = parseAutoCompactOverride(body.autoCompactOverride);
      if (!parsed.ok) {
        throw new ValidationError(parsed.error);
      }
      autoCompactOverride = body.autoCompactOverride.trim();
    }
    let sessionDefaults: Record<string, string> | undefined;
    if (body.sessionDefaults !== undefined) {
      if (!isObject(body.sessionDefaults)) {
        throw new ValidationError('sessionDefaults must be an object');
      }
      sessionDefaults = Object.fromEntries(
        Object.entries(body.sessionDefaults).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[1].length > 0,
        ),
      );
    }
    const skipPermissions = body.dangerouslySkipPermissions as boolean | undefined;
    const config = await deps.configStore.update((cfg) => ({
      ...cfg,
      ...(skipPermissions === undefined && autoCompactOverride === undefined
        ? {}
        : {
            agy: {
              ...cfg.agy,
              ...(skipPermissions === undefined
                ? {}
                : { dangerouslySkipPermissions: skipPermissions }),
              ...(autoCompactOverride === undefined ? {} : { autoCompactOverride }),
            },
          }),
      ...(sessionDefaults === undefined ? {} : { sessionDefaults }),
      ...(idleTimeoutMinutes === undefined
        ? {}
        : { server: { ...cfg.server, idleTimeoutMinutes } }),
    }));
    return c.json({
      ok: true,
      dangerouslySkipPermissions: config.agy.dangerouslySkipPermissions ?? true,
      sessionDefaults: config.sessionDefaults ?? {},
      idleTimeoutMinutes: config.server.idleTimeoutMinutes,
      autoCompactOverride: config.agy.autoCompactOverride ?? '',
    });
  });

  app.get('/api/sessions/:id/tree', async (c) => {
    const rawRootIdx = c.req.query('rootIndex');
    const rootIndex = rawRootIdx === undefined || rawRootIdx === '' ? 0 : Number(rawRootIdx);
    const relPath = c.req.query('path') ?? '';
    const roots = await deps.sessionManager.getSessionRoots(c.req.param('id'));
    const tree = await deps.workspaceRegistry.listDirectoryTree(roots, rootIndex, relPath);
    return c.json(tree);
  });

  app.get('/api/sessions/:id/file', async (c) => {
    const rawRootIdx = c.req.query('rootIndex');
    const rootIndex = rawRootIdx === undefined || rawRootIdx === '' ? 0 : Number(rawRootIdx);
    const relPath = c.req.query('path') ?? '';
    const roots = await deps.sessionManager.getSessionRoots(c.req.param('id'));
    const preview = await deps.workspaceRegistry.readWorkspaceFilePreview(roots, rootIndex, relPath);
    return c.json(preview);
  });

  app.get('/api/sessions/:id/asset', async (c) => {
    const sessionId = c.req.param('id');
    validateSessionId(sessionId);
    const rawPath = c.req.query('path') ?? '';
    if (!rawPath) {
      throw new ValidationError('Query parameter "path" is required');
    }
    let targetPath = rawPath;
    if (rawPath.startsWith('file://')) {
      try {
        targetPath = fileURLToPath(rawPath);
      } catch {
        throw new ValidationError('Invalid file:// asset path');
      }
    }
    const mimeType = assetMimeTypeForFileName(targetPath);
    if (!mimeType) {
      throw new ValidationError(
        `Unsupported asset extension: ${path.extname(targetPath).toLowerCase() || '(none)'}`,
      );
    }
    const rawRootIdx = c.req.query('rootIndex');
    const rootIndex = rawRootIdx === undefined || rawRootIdx === '' ? 0 : Number(rawRootIdx);
    if (!Number.isInteger(rootIndex) || rootIndex < 0) {
      throw new ValidationError('Invalid rootIndex');
    }
    const roots = await deps.sessionManager.getSessionRoots(sessionId);
    const brainRoot = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
    const assetRoots = roots.includes(brainRoot) ? roots : [...roots, brainRoot];
    // A relative path belongs to the root the user is looking at, which is
    // not necessarily the first one.
    const baseRoot = await deps.workspaceRegistry.resolveWorkspaceRoot(roots, rootIndex);
    const resolvedTarget = path.isAbsolute(targetPath)
      ? targetPath
      : path.resolve(baseRoot, targetPath);
    if (hasSystemGeneratedSegment(resolvedTarget)) {
      throw new SecurityError('Access to .system_generated is prohibited');
    }
    const file = await readSafeBinaryFile(resolvedTarget, assetRoots, 10 * 1024 * 1024);
    return new Response(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, max-age=300',
      },
    });
  });

  app.put('/api/sessions/:id/file', async (c) => {
    const rawRootIdx = c.req.query('rootIndex');
    const rootIndex = rawRootIdx === undefined || rawRootIdx === '' ? 0 : Number(rawRootIdx);
    const relPath = c.req.query('path') ?? '';
    const body = await readJsonBody<{
      content?: unknown;
      baseHash?: unknown;
      createIfMissing?: unknown;
    }>(c.req);
    if (typeof body.content !== 'string') {
      throw new ValidationError('Body field "content" must be a string');
    }
    if (body.baseHash !== undefined && typeof body.baseHash !== 'string') {
      throw new ValidationError('Body field "baseHash" must be a string');
    }
    const canCreatePrompt =
      body.createIfMissing === true && (relPath === 'AGENTS.md' || relPath === 'GEMINI.md');
    const roots = await deps.sessionManager.getSessionRoots(c.req.param('id'));
    const written = await deps.workspaceRegistry.writeWorkspaceFile(
      roots,
      rootIndex,
      relPath,
      body.content,
      body.baseHash,
      canCreatePrompt,
    );
    return c.json(written);
  });

  // 5. Git Diff & Artifacts (read-only)
  app.get('/api/sessions/:id/diff', async (c) => {
    const cwd = await deps.sessionManager.getSessionCwd(c.req.param('id'));
    const summary = await deps.diffArtifactService.getDiffSummary(cwd);
    return c.json(summary);
  });

  app.get('/api/sessions/:id/diff/file', async (c) => {
    const filePath = c.req.query('path');
    if (!filePath) {
      throw new ValidationError('Query parameter "path" is required');
    }
    const cwd = await deps.sessionManager.getSessionCwd(c.req.param('id'));
    const diff = await deps.diffArtifactService.getFileDiff(cwd, filePath);
    return c.json(diff);
  });

  app.get('/api/sessions/:id/artifacts', async (c) => {
    const list = await deps.diffArtifactService.listArtifacts(c.req.param('id'));
    return c.json(list);
  });

  // Worker diagnostics: what the `agy acp` process behind this session is
  // doing, and what it logged when a turn failed.
  app.get('/api/sessions/:id/diagnostics', async (c) => {
    return c.json(await deps.sessionManager.getSessionDiagnostics(c.req.param('id')));
  });

  app.get('/api/sessions/:id/artifacts/content', async (c) => {
    const relPath = c.req.query('path');
    if (!relPath) {
      throw new ValidationError('Query parameter "path" is required');
    }
    const artifact = await deps.diffArtifactService.readArtifact(c.req.param('id'), relPath);
    const rawMode = c.req.query('raw');
    if (rawMode === '1' || rawMode === 'true') {
      const payload =
        artifact.encoding === 'base64'
          ? Buffer.from(artifact.content, 'base64')
          : Buffer.from(artifact.content, 'utf8');
      return new Response(payload, {
        status: 200,
        headers: {
          'Content-Type': artifact.mimeType,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      });
    }
    return c.json(artifact);
  });

  app.put('/api/sessions/:id/artifacts/content', async (c) => {
    const relPath = c.req.query('path');
    if (!relPath) {
      throw new ValidationError('Query parameter "path" is required');
    }
    const body = await readJsonBody<{ content?: unknown; baseHash?: unknown }>(c.req);
    if (typeof body.content !== 'string') {
      throw new ValidationError('Body field "content" must be a string');
    }
    if (body.baseHash !== undefined && typeof body.baseHash !== 'string') {
      throw new ValidationError('Body field "baseHash" must be a string');
    }
    const written = await deps.diffArtifactService.writeArtifact(
      c.req.param('id'),
      relPath,
      body.content,
      body.baseHash,
    );
    return c.json(written);
  });

  app.all('/api/*', (c) => c.json({ error: 'API route not found', code: 'NOT_FOUND' }, 404));

  // 6. Static PWA hosting & SPA Fallback
  app.get('*', async (c) => {
    if (!staticDir) {
      return c.text(
        'agy_acp web bundle not built yet. Run "npm run build -w packages/web" or use Vite dev server.',
        404,
      );
    }
    let staticRootReal: string;
    try {
      staticRootReal = await fs.realpath(staticDir);
    } catch {
      return c.text(
        'agy_acp web bundle not built yet. Run "npm run build -w packages/web" or use Vite dev server.',
        404,
      );
    }

    const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
    const rel = reqPath.replace(/^\/+/, '');
    const candidate = path.resolve(staticRootReal, rel);

    const serveFile = async (resolvedPath: string) => {
      const data = await fs.readFile(resolvedPath);
      const ext = path.extname(resolvedPath).toLowerCase();
      const mime = STATIC_MIME_MAP[ext] ?? 'application/octet-stream';
      const baseName = path.basename(resolvedPath);
      // Unhashed files must be revalidated: a year-long immutable cache on
      // `boot.js` pins every phone to the first version it ever downloaded.
      const cacheControl =
        baseName === 'index.html' ||
        baseName === 'sw.js' ||
        baseName === 'manifest.webmanifest' ||
        baseName === 'boot.js'
          ? 'no-cache'
          : 'public, max-age=31536000, immutable';
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Cache-Control': cacheControl,
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer',
          ...(ext === '.html' ? { 'Content-Security-Policy': PWA_CSP } : {}),
        },
      });
    };

    try {
      const resolved = await assertPathWithinRoots(candidate, [staticRootReal]);
      const stat = await fs.stat(resolved);
      if (stat.isFile()) {
        return await serveFile(resolved);
      }
    } catch (err) {
      if (!(err instanceof NotFoundError)) {
        throw err;
      }
    }

    // SPA Fallback for client routes (avoid serving index.html for missing .js/.css/.png assets)
    if (!path.extname(reqPath)) {
      const indexPath = path.join(staticRootReal, 'index.html');
      try {
        const stat = await fs.stat(indexPath);
        if (stat.isFile()) {
          return await serveFile(indexPath);
        }
      } catch {
        // index.html missing
      }
    }

    return c.text('Not found', 404);
  });

  // 7. Node HTTP server + WS upgrade server
  const server = createAdaptorServer({ fetch: app.fetch }) as http.Server;
  // Cloudflare Tunnel keeps pooled origin connections for 90s
  // (proxy-keepalive-timeout) while Node closes idle keep-alive sockets after
  // 5s. The tunnel then hands a connection the origin already closed to the
  // next request, and the request dies as "http2: stream closed". Hold the
  // origin socket open longer than the pool does.
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 36 * 1024 * 1024,
    perMessageDeflate: { threshold: 1024 },
  });

  const aliveSockets = new WeakMap<WebSocket, boolean>();
  const wsRemotes = new WeakMap<WebSocket, string>();
  const wsSockets = new WeakMap<WebSocket, import('node:net').Socket>();
  /** Timestamp of the last frame we received, so a close can say whether the socket was idle. */
  const wsLastRx = new WeakMap<WebSocket, number>();

  /** Timestamped so a reconnect storm can be read as a timeline, not a pile of lines. */
  const wsLog = (message: string) => console.log(`[WS] ${new Date().toISOString()} ${message}`);

  const heartbeatInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (aliveSockets.get(client) === false) {
        wsLog(`heartbeat timeout, terminating remote=${wsRemotes.get(client) ?? 'unknown'}`);
        client.terminate();
        continue;
      }
      aliveSockets.set(client, false);
      try {
        client.ping();
        // The Cloudflare edge closes idle WebSockets after ~100s and it is not
        // clear that it counts protocol-level control frames as activity. A
        // real message is traffic the edge cannot ignore.
        if (client.readyState === client.OPEN) {
          client.send(JSON.stringify({ type: 'ping' }));
        }
      } catch {
        client.terminate();
      }
    }
  }, 25_000);
  heartbeatInterval.unref();

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const originHeader = Array.isArray(req.headers.origin)
      ? req.headers.origin[0]
      : req.headers.origin;
    const hostHeader = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
    const secFetchSite = Array.isArray(req.headers['sec-fetch-site'])
      ? req.headers['sec-fetch-site'][0]
      : req.headers['sec-fetch-site'];
    const remote = req.socket.remoteAddress ?? 'unknown';
    if (!isAllowedBrowserOrigin(originHeader, hostHeader, secFetchSite)) {
      wsLog(
        `upgrade rejected origin=${originHeader ?? '-'} host=${hostHeader ?? '-'} secFetchSite=${secFetchSite ?? '-'} remote=${remote}`,
      );
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wsLog(
      `upgrade origin=${originHeader ?? '-'} host=${hostHeader ?? '-'} secFetchSite=${secFetchSite ?? '-'} remote=${remote}`,
    );
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    const remote = req?.socket?.remoteAddress ?? 'unknown';
    wsRemotes.set(ws, remote);
    if (req?.socket) wsSockets.set(ws, req.socket);
    wsLastRx.set(ws, Date.now());
    aliveSockets.set(ws, true);
    ws.on('pong', () => {
      wsLastRx.set(ws, Date.now());
      aliveSockets.set(ws, true);
    });

    const sink: WsClientSink = {
      send(message: ServerWsMessage) {
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify(message));
        }
      },
    };

    const sendError = (err: unknown, sessionId?: string) => {
      if (err instanceof AppError) {
        sink.send({ type: 'error', sessionId, code: err.code, message: err.message });
        return;
      }
      console.error('[HttpWsGateway] Unexpected WS error:', err);
      sink.send({
        type: 'error',
        sessionId,
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
      });
    };

    ws.on('message', (data) => {
      wsLastRx.set(ws, Date.now());
      const rawText = typeof data === 'string' ? data : data.toString('utf8');
      let msg: ClientWsMessage;
      try {
        msg = parseClientWsMessage(rawText);
      } catch (err) {
        sendError(err);
        return;
      }

      switch (msg.type) {
        case 'subscribe_overview': {
          deps.hub.subscribeOverview(sink);
          break;
        }
        case 'subscribe': {
          deps.hub.subscribeSession(msg.sessionId, sink, msg.lastSeq, msg.epoch);
          break;
        }
        case 'unsubscribe': {
          deps.hub.unsubscribeSession(msg.sessionId, sink);
          break;
        }
        case 'prompt': {
          void deps.sessionManager
            .sendPrompt(
              msg.sessionId,
              {
                text: msg.text,
                files: msg.files,
                images: msg.images,
              },
              msg.mode ?? 'now',
            )
            .catch((err) => sendError(err, msg.sessionId));
          break;
        }
        case 'permission_response': {
          try {
            deps.sessionManager.respondPermission(msg.sessionId, msg.requestId, msg.optionId);
          } catch (err) {
            sendError(err, msg.sessionId);
          }
          break;
        }
        case 'set_config': {
          void deps.sessionManager
            .setConfig(msg.sessionId, msg.configId, msg.value)
            .catch((err) => sendError(err, msg.sessionId));
          break;
        }
        case 'cancel': {
          void deps.sessionManager
            .cancel(msg.sessionId)
            .catch((err) => sendError(err, msg.sessionId));
          break;
        }
        case 'queue_remove': {
          void deps.sessionManager
            .removeQueuedPrompt(msg.sessionId, msg.messageId)
            .catch((err) => sendError(err, msg.sessionId));
          break;
        }
        case 'queue_clear': {
          void deps.sessionManager.clearQueuedPrompts(msg.sessionId).catch((err) =>
            sendError(err, msg.sessionId),
          );
          break;
        }
      }
    });

    const cleanup = (reason: string) => {
      deps.hub.unsubscribeSink(sink);
      // A bare "code=1006" says the socket died but not why. The TCP state tells
      // the two apart: an idle socket was dropped by a timeout, a socket that
      // was actively exchanging pings was killed from the outside (Cloudflare
      // edge reset, or the tunnel lost its edge connection).
      const sock = wsSockets.get(ws);
      const lastRx = wsLastRx.get(ws) ?? Date.now();
      const idleSec = Math.round((Date.now() - lastRx) / 1000);
      const tcp = sock
        ? ` idle=${idleSec}s tcp=${sock.destroyed ? 'closed' : 'open'}${
            sock.errored ? ` err=${sock.errored.message}` : ''
          } rx=${sock.bytesRead}B tx=${sock.bytesWritten}B`
        : '';
      wsLog(`closed reason=${reason} remote=${remote}${tcp}`);
    };
    ws.on('close', (code, reason) => cleanup(`code=${code} reason=${reason.toString()}`));
    ws.on('error', (err) => cleanup(`error=${err.message}`));
  });

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  return {
    app,
    server,
    wss,
    async listen(host?: string, port?: number) {
      const listenHost = host ?? deps.runtimeConfig.server.host;
      const listenPort = port ?? deps.runtimeConfig.server.port;
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => {
          server.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.off('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(listenPort, listenHost);
      });
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        return { host: addr.address, port: addr.port };
      }
      return { host: listenHost, port: listenPort };
    },
    async close() {
      clearInterval(heartbeatInterval);
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // Ignore
        }
      }
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
      if (server.listening) {
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        });
      }
    },
  };
}
