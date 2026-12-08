import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import * as crypto from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import {
  type AnyMessage,
  type ClientConnection,
  type ContentBlock,
  PROTOCOL_VERSION,
  RequestError,
  type SessionConfigOption,
  type SessionInfo,
  type SessionModeState,
  type SessionNotification,
  type SessionUpdate,
  type SetSessionConfigOptionRequest,
  client as createAcpClient,
  methods,
  ndJsonStream,
} from '@agentclientprotocol/sdk';
import type {
  AvailableCommand,
  ConfigOption,
  ConfigOptionValue,
  DomainEvent,
  PendingPermission,
  ProxyEnvConfig,
} from '@agy-acp/shared';
import { buildChildEnvironment } from '../platform/childEnv.js';
import { terminateProcessTree } from '../platform/processControl.js';
import { spawnSpecFor } from '../platform/windowsShim.js';

const KNOWN_SESSION_UPDATES = new Set([
  'user_message_chunk',
  'agent_message_chunk',
  'agent_thought_chunk',
  'tool_call',
  'tool_call_update',
  'plan',
  'available_commands_update',
  'current_mode_update',
  'config_option_update',
  'session_info_update',
  'usage_update',
  'notice',
  'compaction_update',
  'compaction_summary_chunk',
]);

const KNOWN_CONTENT_TYPES = new Set(['text', 'image', 'audio', 'resource_link', 'resource']);

const STDERR_MAX_LINES = 100;

export interface AcpAdapterOptions {
  binPath: string;
  args?: string[];
  cwd?: string;
  proxyEnv?: ProxyEnvConfig;
  /** Extra environment variables handed to the worker process. */
  extraEnv?: Record<string, string | undefined>;
  onEvent?: (sessionId: string, event: DomainEvent) => void;
  onSessionInfo?: (sessionId: string, info: { title?: string | null; updatedAt?: string | null }) => void;
  onExit?: (info: { code: number | null; signal: NodeJS.Signals | null; stderr: string[] }) => void;
}

export interface NormalizedInitializeResult {
  protocolVersion: number;
  agentInfo: {
    name: string;
    version: string;
    title?: string;
  } | null;
  agentCapabilities: Record<string, unknown> | null;
  authMethods: Array<{ id: string; name: string; description?: string | null }>;
}

export interface NormalizedSessionListEntry {
  sessionId: string;
  cwd: string;
  additionalDirectories: string[];
  title: string;
  updatedAt: string | null;
}

export interface NormalizedSessionSetupResult {
  sessionId: string;
  configOptions: ConfigOption[];
  usingLegacyModes: boolean;
}

export interface PromptAttachmentFile {
  resolvedPath: string;
  content: string;
}

export interface PromptAttachmentImage {
  mimeType: string;
  data: string;
}

export function isAuthFailure(err: unknown, stderrLines: string[] = []): boolean {
  if (err instanceof RequestError && err.code === -32000) {
    return true;
  }
  const combined = [
    err instanceof Error ? err.message : String(err ?? ''),
    ...stderrLines.slice(-15),
  ].join('\n');
  return /auth(?:entication)?\s*required|unauthenticated|not logged in|token expired|invalid_grant|oauth|agy\s+acp\s+--login/i.test(
    combined,
  );
}

export function normalizeAcpTimestamp(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('0001-01-01')) return null;
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  const date = new Date(ms);
  if (date.getUTCFullYear() <= 1) return null;
  return date.toISOString();
}

function normalizeSelectOptions(
  rawOptions: Extract<SessionConfigOption, { type: 'select' }>['options'],
): ConfigOptionValue[] {
  const result: ConfigOptionValue[] = [];
  for (const item of rawOptions) {
    if ('group' in item && Array.isArray(item.options)) {
      for (const child of item.options) {
        result.push({
          value: child.value,
          name: child.name,
          description: child.description ?? undefined,
          group: item.name,
        });
      }
    } else if ('value' in item) {
      result.push({
        value: item.value,
        name: item.name,
        description: item.description ?? undefined,
      });
    }
  }
  return result;
}

export function normalizeConfigOptions(
  rawOptions: SessionConfigOption[] | null | undefined,
  modes?: SessionModeState | null,
): { configOptions: ConfigOption[]; usingLegacyModes: boolean } {
  const normalized: ConfigOption[] = [];

  if (Array.isArray(rawOptions)) {
    for (const opt of rawOptions) {
      if (opt.type === 'select') {
        normalized.push({
          id: opt.id,
          name: opt.name,
          description: opt.description ?? undefined,
          category: opt.category ?? undefined,
          type: 'select',
          currentValue: opt.currentValue,
          options: normalizeSelectOptions(opt.options),
        });
      } else if (opt.type === 'boolean') {
        normalized.push({
          id: opt.id,
          name: opt.name,
          description: opt.description ?? undefined,
          category: opt.category ?? undefined,
          type: 'boolean',
          currentValue: String(opt.currentValue),
          options: [
            { value: 'true', name: '开启' },
            { value: 'false', name: '关闭' },
          ],
        });
      }
    }
  }

  let usingLegacyModes = false;
  const hasModeOption = normalized.some((o) => o.id === 'mode' || o.category === 'mode');
  if (!hasModeOption && modes && Array.isArray(modes.availableModes) && modes.availableModes.length > 0) {
    usingLegacyModes = true;
    normalized.push({
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue: modes.currentModeId,
      options: modes.availableModes.map((m) => ({
        value: m.id,
        name: m.name,
        description: m.description ?? undefined,
      })),
    });
  }

  return { configOptions: normalized, usingLegacyModes };
}

/** Flattens the text of a content block list, ignoring non-text blocks. */
function joinContentText(blocks: Array<{ type: string }> | null | undefined): string | undefined {
  if (!blocks || blocks.length === 0) return undefined;
  const text = blocks
    .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
    .map((b) => b.text)
    .join('');
  return text.length > 0 ? text : undefined;
}

function buildChildEnv(
  proxyEnv?: ProxyEnvConfig,
  extraEnv?: Record<string, string | undefined>,
): NodeJS.ProcessEnv {
  return buildChildEnvironment(process.env, { ...(proxyEnv ?? {}), ...(extraEnv ?? {}) });
}

interface PendingPermissionWaiter {
  sessionId: string;
  resolve: (outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' }) => void;
}

/**
 * Single isolation boundary for `@agentclientprotocol/sdk` and child `agy acp` processes.
 * Spawns via `shell: false`, injects proxy env, handles permissions, and degrades unknown ACP updates safely.
 */
export class AcpAdapter {
  private readonly options: AcpAdapterOptions;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private connection: ClientConnection | null = null;
  private readonly stderrLines: string[] = [];
  private readonly pendingPermissions = new Map<string, PendingPermissionWaiter>();
  private lastConfigBySession = new Map<string, ConfigOption[]>();
  private legacyModeBySession = new Map<string, boolean>();
  private disposed = false;

  constructor(options: AcpAdapterOptions) {
    this.options = options;
  }

  getStderrLines(): string[] {
    return [...this.stderrLines];
  }

  /** The OS process id of the running worker, or null when it is not up. */
  getPid(): number | null {
    return this.proc?.pid ?? null;
  }

  /** The argument list this worker was spawned with. */
  getSpawnArgs(): string[] {
    return [...(this.options.args ?? ['acp', '--stdio'])];
  }

  isRunning(): boolean {
    return this.proc !== null && !this.disposed && this.proc.exitCode === null && !this.proc.killed;
  }

  private ensureConnected(): ClientConnection {
    if (this.disposed) {
      throw new Error('ACP adapter has been disposed');
    }
    if (this.connection && this.proc) {
      return this.connection;
    }

    const args = this.options.args ?? ['acp', '--stdio'];
    // On Windows the CLI may be an npm `.cmd` shim, which Node refuses to
    // spawn without a shell; the shim is unpacked into its real command.
    const spec = spawnSpecFor(this.options.binPath, args);
    const proc = spawn(spec.command, spec.args, {
      cwd: this.options.cwd,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildChildEnv(this.options.proxyEnv, this.options.extraEnv),
      // Own process group, so the tools and MCP servers the CLI starts can be
      // terminated together with it instead of being left behind.
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    this.proc = proc;

    proc.stdin.on('error', () => {
      // Ignore EPIPE when child exits mid-write; exit handler reports state cleanly.
    });

    let stderrRemainder = '';
    proc.stderr.on('data', (chunk: Buffer | string) => {
      stderrRemainder += chunk.toString();
      const parts = stderrRemainder.split(/\r?\n/);
      stderrRemainder = parts.pop() ?? '';
      for (const line of parts) {
        if (!line) continue;
        this.stderrLines.push(line);
        if (this.stderrLines.length > STDERR_MAX_LINES) {
          this.stderrLines.shift();
        }
      }
    });

    let processEnded = false;
    const handleProcessEnded = (code: number | null, signal: NodeJS.Signals | null) => {
      if (processEnded) return;
      processEnded = true;
      if (stderrRemainder) {
        this.stderrLines.push(stderrRemainder);
        stderrRemainder = '';
      }
      this.cancelAllPendingPermissions();
      this.connection = null;
      this.proc = null;
      if (!this.disposed) {
        this.options.onExit?.({ code, signal, stderr: [...this.stderrLines] });
      }
    };

    proc.on('exit', (code, signal) => handleProcessEnded(code, signal));
    proc.on('close', (code, signal) => handleProcessEnded(code, signal));
    proc.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code;
      this.stderrLines.push(
        code === 'ENOENT'
          ? `Process error: could not execute "${this.options.binPath}" (ENOENT). ` +
            `Install the Antigravity CLI and make sure it is on PATH, or set an absolute ` +
            `path in the "agy.binPath" field of ~/.agy-acp/config.json.`
          : `Process error: ${err.message}`,
      );
      handleProcessEnded(null, null);
    });

    const rawReadable = Readable.toWeb(proc.stdout) as ReadableStream<Uint8Array>;
    const rawWritable = Writable.toWeb(proc.stdin) as WritableStream<Uint8Array>;
    const baseStream = ndJsonStream(rawWritable, rawReadable);

    // Anti-fragility interceptor: catch unrecognized sessionUpdate / ContentBlock variants before
    // @agentclientprotocol/sdk's strict SessionUpdateRouter Zod parser rejects them and drops the message.
    const resilientReadable = baseStream.readable.pipeThrough(
      new TransformStream<AnyMessage, AnyMessage>({
        transform: (message, controller) => {
          if (this.interceptUnknownSessionUpdate(message)) {
            return;
          }
          controller.enqueue(message);
        },
      }),
    );

    const app = createAcpClient({ name: 'agy_acp-bridge' });

    app.onNotification(methods.client.session.update, (ctx) => {
      this.handleSessionNotification(ctx.params);
    });

    app.onNotification('*', (ctx) => {
      const paramsObj =
        ctx.params && typeof ctx.params === 'object'
          ? (ctx.params as Record<string, unknown>)
          : undefined;
      const sessionId = typeof paramsObj?.sessionId === 'string' ? paramsObj.sessionId : undefined;
      console.warn(`[AcpAdapter] Unknown notification method: ${ctx.method}`);
      if (sessionId) {
        this.options.onEvent?.(sessionId, {
          type: 'unknown_event',
          rawType: ctx.method,
          payload: ctx.params,
        });
      }
    });

    app.onRequest(methods.client.session.requestPermission, async (ctx) => {
      const reqId = String(ctx.requestId ?? crypto.randomUUID());
      const { sessionId, toolCall, options } = ctx.params;

      const permission: PendingPermission = {
        requestId: reqId,
        sessionId,
        toolCall: {
          toolCallId: toolCall.toolCallId,
          title: toolCall.title ?? undefined,
          kind: toolCall.kind ?? undefined,
          status: toolCall.status ?? undefined,
          rawInput: toolCall.rawInput,
          locations: toolCall.locations?.map((loc) => ({
            path: loc.path,
            line: loc.line ?? undefined,
          })),
        },
        options: options.map((opt) => ({
          optionId: opt.optionId,
          name: opt.name,
          kind: opt.kind,
        })),
        createdAt: new Date().toISOString(),
      };

      return new Promise((resolve) => {
        let settled = false;
        const onAbort = () => {
          if (settled) return;
          this.options.onEvent?.(sessionId, {
            type: 'permission_resolved',
            requestId: reqId,
            optionId: '',
            outcome: 'cancelled',
          });
          finish({ outcome: 'cancelled' });
        };

        const finish = (
          outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' },
        ) => {
          if (settled) return;
          settled = true;
          ctx.signal.removeEventListener('abort', onAbort);
          this.pendingPermissions.delete(reqId);
          resolve({ outcome });
        };

        this.pendingPermissions.set(reqId, {
          sessionId,
          resolve: finish,
        });

        if (ctx.signal.aborted) {
          onAbort();
          return;
        }
        ctx.signal.addEventListener('abort', onAbort, { once: true });

        this.options.onEvent?.(sessionId, {
          type: 'permission_request',
          permission,
        });
      });
    });

    const conn = app.connect({
      readable: resilientReadable,
      writable: baseStream.writable,
    });
    this.connection = conn;
    return conn;
  }

  private interceptUnknownSessionUpdate(message: AnyMessage): boolean {
    if (
      !message ||
      typeof message !== 'object' ||
      !('method' in message) ||
      'id' in message ||
      message.method !== methods.client.session.update
    ) {
      return false;
    }

    const params = (message as { params?: unknown }).params;
    if (!params || typeof params !== 'object') {
      return false;
    }
    const p = params as Record<string, unknown>;
    const sessionId = typeof p.sessionId === 'string' ? p.sessionId : null;
    const update = p.update;
    if (!sessionId || !update || typeof update !== 'object') {
      return false;
    }

    const updateObj = update as Record<string, unknown>;
    const updateType = updateObj.sessionUpdate;
    if (typeof updateType !== 'string' || !KNOWN_SESSION_UPDATES.has(updateType)) {
      console.warn(`[AcpAdapter] Unknown sessionUpdate type: ${String(updateType)}`);
      this.options.onEvent?.(sessionId, {
        type: 'unknown_event',
        rawType: String(updateType ?? 'unknown'),
        payload: update,
      });
      return true;
    }

    if (
      updateType === 'user_message_chunk' ||
      updateType === 'agent_message_chunk' ||
      updateType === 'agent_thought_chunk' ||
      updateType === 'compaction_summary_chunk'
    ) {
      const content = updateObj.content as Record<string, unknown> | undefined;
      const contentType = content?.type;
      if (typeof contentType !== 'string' || !KNOWN_CONTENT_TYPES.has(contentType)) {
        console.warn(`[AcpAdapter] Unknown ContentBlock type in ${updateType}: ${String(contentType)}`);
        this.options.onEvent?.(sessionId, {
          type: 'unknown_event',
          rawType: `${updateType}:${String(contentType ?? 'unknown')}`,
          payload: update,
        });
        return true;
      }
    }

    return false;
  }

  private handleSessionNotification(notification: SessionNotification): void {
    const { sessionId, update } = notification;
    this.dispatchSessionUpdate(sessionId, update);
  }

  private mergeLegacyModeIfNeeded(sessionId: string, nextOptions: ConfigOption[]): ConfigOption[] {
    if (
      this.legacyModeBySession.get(sessionId) === true &&
      !nextOptions.some((o) => o.id === 'mode' || o.category === 'mode')
    ) {
      const prevMode = this.lastConfigBySession
        .get(sessionId)
        ?.find((o) => o.id === 'mode' || o.category === 'mode');
      if (prevMode) {
        return [...nextOptions, prevMode];
      }
    }
    this.legacyModeBySession.set(sessionId, false);
    return nextOptions;
  }

  private dispatchSessionUpdate(sessionId: string, update: SessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'agent_thought_chunk': {
        if (update.content.type === 'text') {
          this.options.onEvent?.(sessionId, {
            type: 'thought_delta',
            delta: update.content.text,
          });
        } else {
          this.options.onEvent?.(sessionId, {
            type: 'unknown_event',
            rawType: `agent_thought_chunk:${update.content.type}`,
            payload: update.content,
          });
        }
        break;
      }

      case 'agent_message_chunk': {
        const content = update.content as Record<string, unknown>;
        if (content.type === 'text' && typeof content.text === 'string') {
          this.options.onEvent?.(sessionId, {
            type: 'text_delta',
            delta: content.text,
          });
        } else if (
          content.type === 'image' &&
          typeof content.mimeType === 'string' &&
          (typeof content.data === 'string' || typeof content.uri === 'string')
        ) {
          this.options.onEvent?.(sessionId, {
            type: 'image_delta',
            mimeType: content.mimeType,
            data: typeof content.data === 'string' ? content.data : undefined,
            uri: typeof content.uri === 'string' ? content.uri : undefined,
          });
        } else if (content.type === 'resource_link' || content.type === 'resource') {
          const inner =
            content.type === 'resource' && content.resource && typeof content.resource === 'object'
              ? (content.resource as Record<string, unknown>)
              : content;
          const uri = typeof inner.uri === 'string' ? inner.uri : undefined;
          const mimeType = typeof inner.mimeType === 'string' ? inner.mimeType : undefined;
          const blob = typeof inner.blob === 'string' ? inner.blob : undefined;
          const inferredMime =
            mimeType ??
            (uri && /\.(png)$/i.test(uri)
              ? 'image/png'
              : uri && /\.(jpe?g)$/i.test(uri)
                ? 'image/jpeg'
                : uri && /\.(webp)$/i.test(uri)
                  ? 'image/webp'
                  : uri && /\.(gif)$/i.test(uri)
                    ? 'image/gif'
                    : undefined);
          if (inferredMime && inferredMime.startsWith('image/') && (blob || uri)) {
            this.options.onEvent?.(sessionId, {
              type: 'image_delta',
              mimeType: inferredMime,
              data: blob,
              uri,
              alt:
                typeof content.name === 'string'
                  ? content.name
                  : typeof content.title === 'string'
                    ? content.title
                    : undefined,
            });
          } else {
            this.options.onEvent?.(sessionId, {
              type: 'unknown_event',
              rawType: `agent_message_chunk:${String(content.type)}`,
              payload: update.content,
            });
          }
        } else {
          this.options.onEvent?.(sessionId, {
            type: 'unknown_event',
            rawType: `agent_message_chunk:${update.content.type}`,
            payload: update.content,
          });
        }
        break;
      }

      case 'user_message_chunk': {
        const text =
          update.content.type === 'text'
            ? update.content.text
            : `[${update.content.type}]`;
        this.options.onEvent?.(sessionId, {
          type: 'user_message',
          messageId: update.messageId ?? `user-${crypto.randomUUID()}`,
          text,
          timestamp: new Date().toISOString(),
        });
        break;
      }

      case 'tool_call':
      case 'tool_call_update': {
        this.options.onEvent?.(sessionId, {
          type: 'tool_call',
          toolCallId: update.toolCallId,
          title: update.title ?? undefined,
          kind: update.kind ?? undefined,
          status: update.status ?? undefined,
          rawInput: update.rawInput,
          rawOutput: update.rawOutput,
          content: update.content ?? undefined,
          locations: update.locations?.map((l) => ({ path: l.path, line: l.line ?? undefined })),
        });
        break;
      }

      case 'available_commands_update': {
        const commands: AvailableCommand[] = update.availableCommands.map((cmd) => ({
          name: cmd.name,
          description: cmd.description,
          inputHint: cmd.input?.hint,
        }));
        this.options.onEvent?.(sessionId, {
          type: 'commands_updated',
          commands,
        });
        break;
      }

      case 'config_option_update': {
        const { configOptions } = normalizeConfigOptions(update.configOptions, null);
        const merged = this.mergeLegacyModeIfNeeded(sessionId, configOptions);
        this.lastConfigBySession.set(sessionId, merged);
        this.options.onEvent?.(sessionId, {
          type: 'config_updated',
          configOptions: merged,
        });
        break;
      }

      case 'current_mode_update': {
        const current = this.lastConfigBySession.get(sessionId);
        if (current) {
          const updated = current.map((opt) =>
            opt.id === 'mode' || opt.category === 'mode'
              ? { ...opt, currentValue: update.currentModeId }
              : opt,
          );
          this.lastConfigBySession.set(sessionId, updated);
          this.options.onEvent?.(sessionId, {
            type: 'config_updated',
            configOptions: updated,
          });
        }
        break;
      }

      case 'usage_update': {
        this.options.onEvent?.(sessionId, {
          type: 'usage_updated',
          usage: {
            used: update.used,
            size: update.size,
            cost: update.cost
              ? { amount: update.cost.amount, currency: update.cost.currency }
              : undefined,
          },
        });
        break;
      }

      case 'session_info_update': {
        this.options.onSessionInfo?.(sessionId, {
          title: update.title,
          updatedAt: normalizeAcpTimestamp(update.updatedAt ?? undefined),
        });
        break;
      }

      case 'compaction_update': {
        this.options.onEvent?.(sessionId, {
          type: 'compaction_update',
          compactionId: update.compactionId,
          status: update.status,
          summaryText: joinContentText(update.summary),
          error: update.error ?? undefined,
        });
        break;
      }

      case 'compaction_summary_chunk': {
        if (update.content.type === 'text') {
          this.options.onEvent?.(sessionId, {
            type: 'compaction_delta',
            compactionId: update.compactionId,
            text: update.content.text,
          });
        } else {
          this.options.onEvent?.(sessionId, {
            type: 'unknown_event',
            rawType: `compaction_summary_chunk:${update.content.type}`,
            payload: update.content,
          });
        }
        break;
      }

      case 'notice': {
        this.options.onEvent?.(sessionId, {
          type: 'notice',
          level: update.severity,
          title: update.title,
          description: update.description ?? undefined,
        });
        break;
      }

      case 'plan': {
        this.options.onEvent?.(sessionId, {
          type: 'tool_call',
          toolCallId: '__acp_plan__',
          title: '执行计划',
          kind: 'think',
          status: 'completed',
          rawOutput: update.entries,
        });
        break;
      }

      default: {
        // Every update the SDK knows is handled above; this catches a variant
        // a newer agent sends past the typed router.
        const unknown = update as { sessionUpdate?: string };
        console.warn(`[AcpAdapter] Unhandled sessionUpdate variant: ${String(unknown.sessionUpdate)}`);
        this.options.onEvent?.(sessionId, {
          type: 'unknown_event',
          rawType: unknown.sessionUpdate ?? 'unknown',
          payload: update,
        });
        break;
      }
    }
  }

  respondPermission(requestId: string, optionId: string): boolean {
    const waiter = this.pendingPermissions.get(requestId);
    if (!waiter) return false;
    const isCancel = optionId === '__cancel__';
    this.options.onEvent?.(waiter.sessionId, {
      type: 'permission_resolved',
      requestId,
      optionId: isCancel ? '' : optionId,
      outcome: isCancel ? 'cancelled' : 'selected',
    });
    waiter.resolve(isCancel ? { outcome: 'cancelled' } : { outcome: 'selected', optionId });
    return true;
  }

  private cancelAllPendingPermissions(): void {
    for (const [reqId, waiter] of this.pendingPermissions.entries()) {
      this.options.onEvent?.(waiter.sessionId, {
        type: 'permission_resolved',
        requestId: reqId,
        optionId: '',
        outcome: 'cancelled',
      });
      waiter.resolve({ outcome: 'cancelled' });
    }
    this.pendingPermissions.clear();
  }

  async initialize(): Promise<NormalizedInitializeResult> {
    const conn = this.ensureConnected();
    const res = await conn.agent.request(methods.agent.initialize, {
      protocolVersion: PROTOCOL_VERSION,
      // Declaring these lets the agent stream compaction progress and user
      // notices; without them it may stay silent on both.
      clientCapabilities: {
        session: { compaction: {}, notices: {} },
      },
      clientInfo: {
        name: 'agy_acp',
        title: 'Antigravity Mobile Remote Control',
        version: '0.2.0',
      },
    });

    return {
      protocolVersion: res.protocolVersion,
      agentInfo: res.agentInfo
        ? {
            name: res.agentInfo.name,
            version: res.agentInfo.version,
            title: res.agentInfo.title ?? undefined,
          }
        : null,
      agentCapabilities: (res.agentCapabilities as Record<string, unknown> | undefined) ?? null,
      authMethods: (res.authMethods ?? []).map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description ?? undefined,
      })),
    };
  }

  async listSessions(): Promise<NormalizedSessionListEntry[]> {
    const conn = this.ensureConnected();
    const all: SessionInfo[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < 20; page += 1) {
      const res = await conn.agent.request(
        methods.agent.session.list,
        cursor ? { cursor } : {},
      );
      all.push(...res.sessions);
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }

    const normalized: NormalizedSessionListEntry[] = all.map((item) => ({
      sessionId: item.sessionId,
      cwd: item.cwd,
      additionalDirectories: item.additionalDirectories ? [...item.additionalDirectories] : [],
      title: item.title?.trim() || '未命名会话',
      updatedAt: normalizeAcpTimestamp(item.updatedAt ?? undefined),
    }));

    normalized.sort((a, b) => {
      if (a.updatedAt && b.updatedAt) {
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      }
      if (a.updatedAt && !b.updatedAt) return -1;
      if (!a.updatedAt && b.updatedAt) return 1;
      return a.sessionId.localeCompare(b.sessionId);
    });

    return normalized;
  }

  async newSession(params: {
    cwd: string;
    additionalDirectories?: string[];
  }): Promise<NormalizedSessionSetupResult> {
    const conn = this.ensureConnected();
    const res = await conn.agent.request(methods.agent.session.new, {
      cwd: params.cwd,
      mcpServers: [],
      ...(params.additionalDirectories && params.additionalDirectories.length > 0
        ? { additionalDirectories: params.additionalDirectories }
        : {}),
    });
    const { configOptions, usingLegacyModes } = normalizeConfigOptions(
      res.configOptions,
      res.modes,
    );
    this.lastConfigBySession.set(res.sessionId, configOptions);
    this.legacyModeBySession.set(res.sessionId, usingLegacyModes);
    return {
      sessionId: res.sessionId,
      configOptions,
      usingLegacyModes,
    };
  }

  async loadSession(params: {
    sessionId: string;
    cwd: string;
    additionalDirectories?: string[];
  }): Promise<NormalizedSessionSetupResult> {
    const conn = this.ensureConnected();
    const res = await conn.agent.request(methods.agent.session.load, {
      sessionId: params.sessionId,
      cwd: params.cwd,
      mcpServers: [],
      ...(params.additionalDirectories && params.additionalDirectories.length > 0
        ? { additionalDirectories: params.additionalDirectories }
        : {}),
    });
    const { configOptions, usingLegacyModes } = normalizeConfigOptions(
      res?.configOptions,
      res?.modes,
    );
    this.lastConfigBySession.set(params.sessionId, configOptions);
    this.legacyModeBySession.set(params.sessionId, usingLegacyModes);
    return {
      sessionId: params.sessionId,
      configOptions,
      usingLegacyModes,
    };
  }

  async resumeSession(params: {
    sessionId: string;
    cwd: string;
    additionalDirectories?: string[];
  }): Promise<NormalizedSessionSetupResult> {
    const conn = this.ensureConnected();
    const res = await conn.agent.request(methods.agent.session.resume, {
      sessionId: params.sessionId,
      cwd: params.cwd,
      mcpServers: [],
      ...(params.additionalDirectories && params.additionalDirectories.length > 0
        ? { additionalDirectories: params.additionalDirectories }
        : {}),
    });
    const { configOptions, usingLegacyModes } = normalizeConfigOptions(
      res.configOptions,
      res.modes,
    );
    this.lastConfigBySession.set(params.sessionId, configOptions);
    this.legacyModeBySession.set(params.sessionId, usingLegacyModes);
    return {
      sessionId: params.sessionId,
      configOptions,
      usingLegacyModes,
    };
  }

  async prompt(params: {
    sessionId: string;
    text: string;
    files?: PromptAttachmentFile[];
    images?: PromptAttachmentImage[];
  }): Promise<{ stopReason: string }> {
    const conn = this.ensureConnected();
    const blocks: ContentBlock[] = [];

    if (params.text) {
      blocks.push({ type: 'text', text: params.text });
    }
    for (const file of params.files ?? []) {
      blocks.push({
        type: 'resource',
        resource: {
          uri: pathToFileURL(file.resolvedPath).href,
          mimeType: 'text/plain',
          text: file.content,
        },
      });
    }
    for (const img of params.images ?? []) {
      blocks.push({
        type: 'image',
        mimeType: img.mimeType,
        data: img.data,
      });
    }

    const res = await conn.agent.request(methods.agent.session.prompt, {
      sessionId: params.sessionId,
      prompt: blocks,
    });
    return { stopReason: res.stopReason };
  }

  async setConfigOption(params: {
    sessionId: string;
    configId: string;
    value: string;
  }): Promise<ConfigOption[]> {
    const conn = this.ensureConnected();
    const isLegacyMode =
      params.configId === 'mode' && this.legacyModeBySession.get(params.sessionId) === true;

    if (isLegacyMode) {
      await conn.agent.request(methods.agent.session.setMode, {
        sessionId: params.sessionId,
        modeId: params.value,
      });
      const current = this.lastConfigBySession.get(params.sessionId) ?? [];
      const updated = current.map((opt) =>
        opt.id === 'mode' ? { ...opt, currentValue: params.value } : opt,
      );
      this.lastConfigBySession.set(params.sessionId, updated);
      return updated;
    }

    const existing = this.lastConfigBySession.get(params.sessionId)?.find((o) => o.id === params.configId);
    const req: SetSessionConfigOptionRequest =
      existing?.type === 'boolean'
        ? {
            sessionId: params.sessionId,
            configId: params.configId,
            type: 'boolean' as const,
            value: params.value === 'true',
          }
        : {
            sessionId: params.sessionId,
            configId: params.configId,
            value: params.value,
          };

    const res = await conn.agent.request(methods.agent.session.setConfigOption, req);
    const { configOptions } = normalizeConfigOptions(res.configOptions, null);
    const merged = this.mergeLegacyModeIfNeeded(params.sessionId, configOptions);
    this.lastConfigBySession.set(params.sessionId, merged);
    return merged;
  }

  async cancel(sessionId: string): Promise<void> {
    if (!this.isRunning()) return;
    const conn = this.ensureConnected();
    // ACP: when the client cancels, every pending permission request must be
    // answered with `cancelled`, otherwise the agent waits for us forever.
    this.cancelAllPendingPermissions();
    await conn.agent.notify(methods.agent.session.cancel, { sessionId });
  }

  async closeSession(sessionId: string): Promise<void> {
    if (!this.isRunning()) return;
    const conn = this.ensureConnected();
    await conn.agent.request(methods.agent.session.close, { sessionId });
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelAllPendingPermissions();

    const proc = this.proc;
    const conn = this.connection;
    this.proc = null;
    this.connection = null;

    if (conn) {
      try {
        conn.close();
      } catch {
        // Ignore close error
      }
    }

    if (!proc || proc.exitCode !== null || proc.killed) {
      return;
    }

    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(killTimer);
        resolve();
      };

      proc.once('exit', finish);
      // Signals the whole process group on POSIX, so the CLI's own children go
      // down with it.
      terminateProcessTree(proc, { graceMs: 3000 });

      const killTimer = setTimeout(() => {
        finish();
      }, 3000);
      killTimer.unref();
    });
  }
}
