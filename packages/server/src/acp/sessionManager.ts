import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  AgyConfig,
  AppConfig,
  ChatAttachmentFile,
  ChatAttachmentImage,
  ConfigOption,
  DomainEvent,
  HealthResponse,
  PromptMode,
  SessionDiagnostics,
  SessionListItem,
  WorkerVerdict,
  SessionSnapshot,
  WorkspaceSessionGroup,
} from '@agy-acp/shared';
import {
  AUTO_COMPACT_ENV_VAR,
  DEFAULT_IDLE_TIMEOUT_MINUTES,
  parseAutoCompactOverride,
  resolveAutoCompactThresholdTokens,
} from '@agy-acp/shared';
import type { ConfigStore } from '../config/configStore.js';
import {
  ConflictError,
  FileTooLargeError,
  NotFoundError,
  SecurityError,
  ValidationError,
} from '../errors.js';
import type { SessionEventHub } from '../hub/sessionEventHub.js';
import { SessionSnapshotCache } from '../hub/sessionSnapshotCache.js';
import {
  assertPathWithinRoots,
  readSafeTextFile,
  validateSessionId,
} from '../security/pathGuard.js';
import type { WorkspaceRegistry } from '../workspace/workspaceRegistry.js';
import {
  AcpAdapter,
  isAuthFailure,
  type NormalizedInitializeResult,
  type NormalizedSessionListEntry,
  type PromptAttachmentFile,
  type PromptAttachmentImage,
} from './acpAdapter.js';

const MAX_EMBEDDED_FILE_BYTES = 256 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BASE64_CHARS = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4;
const MAX_PROMPT_FILES = 30;
const MAX_PROMPT_IMAGES = 5;
const MAX_QUEUED_PROMPTS = 20;
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const SERVER_VERSION = '0.2.0';

/**
 * Lines worth showing when a turn failed. The agent logs a lot of benign
 * reconciliation noise at startup ("summary ... conversation not found"), so
 * matching on the word "error" would bury the one line that matters.
 */
const UPSTREAM_ERROR_LINE =
  /agent executor error|transport error|FAILED_PRECONDITION|PERMISSION_DENIED|LOCATION_NOT_ELIGIBLE|not eligible for this service|location is not supported|RESOURCE_EXHAUSTED|quota exceeded|unauthenticated|token has been expired|invalid_grant/i;

/**
 * Reads the agent's log tail into one of the failures a user can act on.
 *
 * The agent reports these to its own log only: the console just sees a bare
 * HTTP status, which is useless for deciding whether to change a proxy, log
 * in again, or wait for a quota window.
 */
export function classifyAgentLog(lines: string[]): WorkerVerdict | null {
  const match = (re: RegExp): string | null => {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i]!;
      if (re.test(line)) return line.trim();
    }
    return null;
  };

  const region =
    match(/LOCATION_NOT_ELIGIBLE|location is not eligible for this service/i) ??
    match(/User location is not supported for the API use/i);
  if (region) return { kind: 'region', detail: region };

  const quota = match(/RESOURCE_EXHAUSTED|quota exceeded/i);
  if (quota) return { kind: 'quota', detail: quota };

  const auth = match(/unauthenticated|token has been expired|invalid_grant/i);
  if (auth) return { kind: 'auth', detail: auth };

  const other = match(/FAILED_PRECONDITION|PERMISSION_DENIED|agent executor error|transport error/i);
  if (other) return { kind: 'unknown', detail: other };

  return null;
}

export interface SessionManagerOptions {
  runtimeConfig: AppConfig;
  spawnArgs?: string[];
  idleCheckIntervalMs?: number;
  now?: () => number;
  onIdleReap?: (sessionId: string) => void;
}

interface InFlightPrompt {
  messageId: string;
  startedAt: number;
  isCompact?: boolean;
}

interface QueuedPrompt {
  messageId: string;
  text: string;
  files: PromptAttachmentFile[];
  images: PromptAttachmentImage[];
  displayFiles: ChatAttachmentFile[];
  displayImages: ChatAttachmentImage[];
  enqueuedAt: string;
}

interface ManagedWorker {
  sessionId: string;
  adapter: AcpAdapter;
  lastActivityAt: number;
  /** When this worker process was spawned. */
  startedAt: number;
  closing: boolean;
  turnPromise: Promise<void> | null;
  /** At most one prompt may be in flight; this is that one. */
  inFlight: InFlightPrompt | null;
  /** Local FIFO of user messages that have not been sent to the agent yet. */
  queue: QueuedPrompt[];
  /**
   * One-slot override: the message that must be dispatched next. It is used by
   * the `interrupt` mode and lives outside the FIFO so that a full queue can
   * never block the user's escape hatch.
   */
  nextOverride: QueuedPrompt | null;
}

interface CachedHealthState {
  agentInfo: NormalizedInitializeResult['agentInfo'];
  protocolVersion: number | null;
  agentCapabilities: Record<string, unknown> | null;
  authHealthy: boolean;
  authErrorMessage?: string;
}

/**
 * Merges a cached session's config options with the latest known catalog so
 * upgraded agent model lists (and newly introduced options) appear in older
 * cached sessions while keeping each session's selected `currentValue`.
 */
export function mergeConfigOptionsWithCatalog(
  cachedOptions: ConfigOption[],
  catalog: ConfigOption[],
): ConfigOption[] {
  if (catalog.length === 0) return cachedOptions;
  if (cachedOptions.length === 0) {
    return catalog.map((opt) => ({ ...opt, options: [...opt.options] }));
  }

  const cachedById = new Map(cachedOptions.map((opt) => [opt.id, opt]));
  const merged: ConfigOption[] = [];
  const seen = new Set<string>();

  for (const catOpt of catalog) {
    seen.add(catOpt.id);
    const prev = cachedById.get(catOpt.id);
    merged.push({
      ...catOpt,
      options: [...catOpt.options],
      currentValue: prev ? prev.currentValue : catOpt.currentValue,
    });
  }

  for (const prev of cachedOptions) {
    if (!seen.has(prev.id)) {
      merged.push(prev);
    }
  }

  return merged;
}

/**
 * Orchestrates isolated per-session `AcpAdapter` worker processes, session lifecycle,
 * crash isolation, idle worker reclamation, and multimodal prompt validation.
 */
export class SessionManager {
  private readonly configStore: ConfigStore;
  private readonly workspaceRegistry: WorkspaceRegistry;
  private readonly hub: SessionEventHub;
  private readonly snapshotCache: SessionSnapshotCache;
  private readonly runtimeConfig: AppConfig;
  private readonly spawnArgs?: string[];
  /** Last catalog of selectable config options, exposed so the console can offer valid values. */
  private configOptionCatalog: ConfigOption[] = [];
  /** Sessions whose worker is allowed to run without per-command approval. */
  private skipPermissionsSessions = new Set<string>();
  private readonly now: () => number;
  private readonly onIdleReap?: (sessionId: string) => void;

  private readonly workers = new Map<string, ManagedWorker>();
  private readonly inFlightAdapters = new Set<AcpAdapter>();
  private readonly sessionLocks = new Map<string, Promise<void>>();
  private readonly earlyEvents = new Map<string, DomainEvent[]>();
  private readonly sessionListCache = new Map<string, NormalizedSessionListEntry>();
  private readonly titleOverridesCache = new Map<string, string>();

  private catalogAdapter: AcpAdapter | null = null;
  private catalogInitPromise: Promise<void> | null = null;
  private healthState: CachedHealthState = {
    agentInfo: null,
    protocolVersion: null,
    agentCapabilities: null,
    authHealthy: true,
  };
  private idleTimer: NodeJS.Timeout | null = null;
  private shuttingDown = false;

  constructor(
    configStore: ConfigStore,
    workspaceRegistry: WorkspaceRegistry,
    hub: SessionEventHub,
    options: SessionManagerOptions,
  ) {
    this.configStore = configStore;
    this.workspaceRegistry = workspaceRegistry;
    this.hub = hub;
    this.snapshotCache = new SessionSnapshotCache(
      path.join(path.dirname(configStore.getConfigPath()), 'cache', 'sessions'),
    );
    this.runtimeConfig = options.runtimeConfig;
    this.spawnArgs = options.spawnArgs;
    this.now = options.now ?? (() => Date.now());
    this.onIdleReap = options.onIdleReap;

    const intervalMs = options.idleCheckIntervalMs ?? 60_000;
    if (intervalMs > 0) {
      this.idleTimer = setInterval(() => {
        void this.reapIdleWorkers();
      }, intervalMs);
      this.idleTimer.unref();
    }
  }

  private async getEffectiveAgyConfig(): Promise<AgyConfig> {
    const fileCfg = await this.configStore.load();
    this.skipPermissionsSessions = new Set(fileCfg.skipPermissionsSessionIds ?? []);
    return {
      binPath: this.runtimeConfig.agy.binPath || fileCfg.agy.binPath,
      proxyEnv: {
        ...fileCfg.agy.proxyEnv,
        ...Object.fromEntries(
          Object.entries(this.runtimeConfig.agy.proxyEnv).filter(([, v]) => v && v.trim() !== ''),
        ),
      },
      dangerouslySkipPermissions: fileCfg.agy.dangerouslySkipPermissions ?? true,
      autoCompactOverride: fileCfg.agy.autoCompactOverride ?? '',
    };
  }

  /**
   * Builds the `agy acp` argument list. `--dangerously-skip-permissions` is
   * added unless it is explicitly disabled, so the agent stops asking for
   * approval on every command or file edit.
   */
  private buildSpawnArgs(agyCfg: AgyConfig, sessionId?: string): string[] {
    const base = this.spawnArgs ?? ['acp', '--stdio'];
    if (base.includes('--dangerously-skip-permissions')) return base;
    const exempt =
      agyCfg.dangerouslySkipPermissions === true ||
      (sessionId ? this.skipPermissionsSessions.has(sessionId) : false);
    if (!exempt) return base;
    return [...base, '--dangerously-skip-permissions'];
  }

  /**
   * The environment for the worker process.
   *
   * The auto-compact threshold tells the CLI how much context it may use
   * before it compresses the conversation on its own. It is read when the
   * worker starts, so a change applies to the next session.
   */
  private buildAutoCompactEnv(agyCfg: AgyConfig): Record<string, string | undefined> {
    const parsed = parseAutoCompactOverride(agyCfg.autoCompactOverride ?? '');
    if (!parsed.ok || parsed.value === null) return {};
    return { [AUTO_COMPACT_ENV_VAR]: parsed.value };
  }

  private async getIdleTimeoutMs(): Promise<number> {
    // The config file is read on every check so a change in the settings
    // takes effect without restarting the service.
    const fileCfg = await this.configStore.load();
    const minutes =
      fileCfg.server.idleTimeoutMinutes ||
      this.runtimeConfig.server.idleTimeoutMinutes ||
      DEFAULT_IDLE_TIMEOUT_MINUTES;
    return minutes * 60 * 1000;
  }

  /**
   * Stores the cumulative step count of a session in the config file.
   *
   * A session that is not loaded still has to show how long it is, and
   * reading the transcript files for that is far too expensive. The count is
   * kept in the hub while the session is live and written back here.
   */
  private persistStepCount(sessionId: string): void {
    // A write that lands while the service is going down is bookkeeping for a
    // process that no longer runs.
    if (this.shuttingDown) return;
    const stepCount = this.hub.getStepCount(sessionId);
    if (stepCount === undefined) return;
    const write = () =>
      this.configStore.update((cfg) => {
        const counts = cfg.sessionStepCounts ?? {};
        if ((counts[sessionId] ?? 0) >= stepCount) return cfg;
        return { ...cfg, sessionStepCounts: { ...counts, [sessionId]: stepCount } };
      });
    // The atomic write renames a temp file over the config, and on Windows
    // that rename loses a race with a reader that holds the file open. The
    // count is written a second time before it is given up on, because a
    // dropped count is a number the session can never show again.
    void write()
      .catch(() => write())
      .catch((err) => {
        // A failed bookkeeping write must never break the session.
        console.warn(`[SessionManager] Failed to persist the step count of ${sessionId}: ${err}`);
      });
  }

  /**
   * The step count of a session, or undefined when the counting is off.
   *
   * A session that is not loaded in this process only knows its count from
   * the config file, so the persisted value is the floor.
   */
  private resolveStepCount(
    sessionId: string,
    persisted: Record<string, number>,
  ): number | undefined {
    if (!this.hub.isStepCountingEnabled()) return undefined;
    return Math.max(this.hub.getStepCount(sessionId) ?? 0, persisted[sessionId] ?? 0);
  }

  private runSessionOp<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.sessionLocks.get(sessionId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.sessionLocks.set(sessionId, tail);
    void tail.finally(() => {
      if (this.sessionLocks.get(sessionId) === tail) {
        this.sessionLocks.delete(sessionId);
      }
    });
    return run;
  }

  private async validatePathInAllowedRoots(
    candidate: string | undefined,
    allowedRoots: string[],
  ): Promise<string | null> {
    if (!candidate) return null;
    try {
      const resolved = await assertPathWithinRoots(candidate, allowedRoots);
      const stat = await fs.stat(resolved);
      return stat.isDirectory() ? resolved : null;
    } catch {
      return null;
    }
  }

  private async filterValidAdditionalDirs(
    dirs: string[],
    allowedRoots: string[],
  ): Promise<string[]> {
    const valid: string[] = [];
    const seen = new Set<string>();
    for (const dir of dirs) {
      const resolved = await this.validatePathInAllowedRoots(dir, allowedRoots);
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        valid.push(resolved);
      }
    }
    return valid;
  }

  private async getDefaultFallbackCwd(allowedRoots: string[]): Promise<string> {
    for (const root of allowedRoots) {
      const valid = await this.validatePathInAllowedRoots(root, allowedRoots);
      if (valid) return valid;
    }
    throw new SecurityError('No accessible allowed root directory configured');
  }

  private async ensureCatalogAdapter(): Promise<AcpAdapter> {
    if (this.catalogAdapter && this.catalogAdapter.isRunning()) {
      return this.catalogAdapter;
    }
    if (this.catalogInitPromise) {
      await this.catalogInitPromise;
      if (this.catalogAdapter && this.catalogAdapter.isRunning()) {
        return this.catalogAdapter;
      }
    }

    const initRun = (async () => {
      if (this.catalogAdapter) {
        await this.catalogAdapter.dispose();
        this.catalogAdapter = null;
      }
      const agyCfg = await this.getEffectiveAgyConfig();
      const adapter = new AcpAdapter({
        binPath: agyCfg.binPath,
        args: this.buildSpawnArgs(agyCfg),
        proxyEnv: agyCfg.proxyEnv,
        onExit: () => {
          if (this.catalogAdapter === adapter) {
            this.catalogAdapter = null;
          }
        },
      });
      this.catalogAdapter = adapter;
      try {
        const initRes = await adapter.initialize();
        this.healthState = {
          ...this.healthState,
          agentInfo: initRes.agentInfo,
          protocolVersion: initRes.protocolVersion,
          agentCapabilities: initRes.agentCapabilities,
        };
      } catch (err) {
        if (this.catalogAdapter === adapter) {
          this.catalogAdapter = null;
        }
        await adapter.dispose();
        throw err;
      }
    })();

    this.catalogInitPromise = initRun.finally(() => {
      this.catalogInitPromise = null;
    });
    await this.catalogInitPromise;
    return this.catalogAdapter!;
  }

  async probeHealth(): Promise<HealthResponse> {
    try {
      await this.ensureCatalogAdapter();
    } catch (err) {
      const stderr = this.catalogAdapter?.getStderrLines() ?? [];
      const authErr = isAuthFailure(err, stderr);
      this.healthState = {
        ...this.healthState,
        authHealthy: !authErr,
        authErrorMessage: err instanceof Error ? err.message : String(err),
      };
    }

    const agyCfg = await this.getEffectiveAgyConfig();

    return {
      ok: this.healthState.agentInfo !== null && this.healthState.authHealthy,
      serverVersion: SERVER_VERSION,
      agyBinPath: this.runtimeConfig.agy.binPath,
      hostPlatform: process.platform,
      agentInfo: this.healthState.agentInfo,
      protocolVersion: this.healthState.protocolVersion,
      agentCapabilities: this.healthState.agentCapabilities,
      authHealthy: this.healthState.authHealthy,
      authErrorMessage: this.healthState.authErrorMessage,
      dangerouslySkipPermissions: agyCfg.dangerouslySkipPermissions ?? true,
      sessionDefaults: (await this.configStore.load()).sessionDefaults ?? {},
      autoCompactOverride: agyCfg.autoCompactOverride ?? '',
      configOptionCatalog: this.configOptionCatalog,
      activeSessionCount: this.workers.size,
      configSummary: {
        host: this.runtimeConfig.server.host,
        port: this.runtimeConfig.server.port,
        idleTimeoutMinutes: Math.round((await this.getIdleTimeoutMs()) / 60_000),
      },
    };
  }

  async listSessions(): Promise<{
    groups: WorkspaceSessionGroup[];
    sessions: SessionListItem[];
  }> {
    const adapter = await this.ensureCatalogAdapter();
    let entries: NormalizedSessionListEntry[] = [];
    try {
      entries = await adapter.listSessions();
      this.healthState = {
        ...this.healthState,
        authHealthy: true,
        authErrorMessage: undefined,
      };
    } catch (err) {
      const stderr = adapter.getStderrLines();
      if (isAuthFailure(err, stderr)) {
        this.healthState = {
          ...this.healthState,
          authHealthy: false,
          authErrorMessage: err instanceof Error ? err.message : String(err),
        };
      }
      throw err;
    }

    this.sessionListCache.clear();
    for (const entry of entries) {
      this.sessionListCache.set(entry.sessionId, entry);
    }

    await this.workspaceRegistry.syncAutoWorkspaces(
      entries.map((e) => ({ sessionId: e.sessionId, cwd: e.cwd })),
    );

    const config = await this.configStore.load();
    const workspaceIds = new Set(config.workspaces.map((w) => w.id));
    const archivedSet = new Set(config.archivedSessionIds ?? []);
    const starredSet = new Set(config.starredSessionIds ?? []);
    const skipPermissionsSet = new Set(config.skipPermissionsSessionIds ?? []);
    const stepCounts = config.sessionStepCounts ?? {};
    const titleOverrides = config.sessionTitleOverrides ?? {};

    this.titleOverridesCache.clear();
    for (const [k, v] of Object.entries(titleOverrides)) {
      this.titleOverridesCache.set(k, v);
    }

    const mergedById = new Map<string, SessionListItem>();
    for (const entry of entries) {
      const mappedWsId = Object.hasOwn(config.sessionWorkspaceMap, entry.sessionId)
        ? config.sessionWorkspaceMap[entry.sessionId]
        : undefined;
      const workspaceId = mappedWsId && workspaceIds.has(mappedWsId) ? mappedWsId : null;
      const snap = this.hub.getSnapshot(entry.sessionId);
      const isLoaded = this.workers.has(entry.sessionId) && Boolean(snap);
      const workMeta = this.hub.getSessionWorkMeta(entry.sessionId);
      const storedExtra =
        config.sessionAdditionalDirs && Object.hasOwn(config.sessionAdditionalDirs, entry.sessionId)
          ? config.sessionAdditionalDirs[entry.sessionId]
          : undefined;
      const overrideTitle = Object.hasOwn(titleOverrides, entry.sessionId)
        ? titleOverrides[entry.sessionId]
        : undefined;

      mergedById.set(entry.sessionId, {
        sessionId: entry.sessionId,
        workspaceId: snap?.workspaceId ?? workspaceId,
        title: overrideTitle || snap?.title || entry.title,
        cwd: snap?.cwd ?? entry.cwd,
        updatedAt: snap?.updatedAt ?? entry.updatedAt,
        status: snap?.status ?? 'idle',
        isLoaded,
        pendingPermissionCount: snap?.pendingPermissions.length ?? 0,
        additionalDirectories: snap?.additionalDirectories ?? storedExtra ?? entry.additionalDirectories,
        archived: archivedSet.has(entry.sessionId),
        starred: starredSet.has(entry.sessionId),
        skipPermissions: skipPermissionsSet.has(entry.sessionId),
        hasCompletedWork: workMeta.hasCompletedWork,
        lastCompletedAt: workMeta.lastCompletedAt,
        stepCount: this.resolveStepCount(entry.sessionId, stepCounts),
      });
    }

    // Ensure active sessions created in-memory also appear even if session/list lags
    for (const worker of this.workers.values()) {
      if (mergedById.has(worker.sessionId)) continue;
      const snap = this.hub.getSnapshot(worker.sessionId);
      if (!snap) continue;
      const workMeta = this.hub.getSessionWorkMeta(worker.sessionId);
      const overrideTitle = Object.hasOwn(titleOverrides, worker.sessionId)
        ? titleOverrides[worker.sessionId]
        : undefined;
      mergedById.set(worker.sessionId, {
        sessionId: snap.sessionId,
        workspaceId: snap.workspaceId,
        title: overrideTitle || snap.title,
        cwd: snap.cwd,
        updatedAt: snap.updatedAt,
        status: snap.status,
        isLoaded: true,
        pendingPermissionCount: snap.pendingPermissions.length,
        additionalDirectories: snap.additionalDirectories,
        archived: archivedSet.has(worker.sessionId),
        starred: starredSet.has(worker.sessionId),
        skipPermissions: skipPermissionsSet.has(worker.sessionId),
        hasCompletedWork: workMeta.hasCompletedWork,
        lastCompletedAt: workMeta.lastCompletedAt,
        stepCount: this.resolveStepCount(worker.sessionId, stepCounts),
      });
    }

    const sessions = Array.from(mergedById.values());
    sessions.sort((a, b) => {
      if (a.updatedAt && b.updatedAt) {
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      }
      if (a.updatedAt && !b.updatedAt) return -1;
      if (!a.updatedAt && b.updatedAt) return 1;
      return a.sessionId.localeCompare(b.sessionId);
    });

    const starredWorkspaceSet = new Set(config.starredWorkspaceIds ?? []);
    const groups: WorkspaceSessionGroup[] = config.workspaces.map((ws) => ({
      id: ws.id,
      name: ws.name,
      path: ws.path,
      isUnassigned: false,
      starred: starredWorkspaceSet.has(ws.id),
      workspace: ws,
      sessions: sessions.filter((s) => s.workspaceId === ws.id),
    }));

    const unassignedSessions = sessions.filter((s) => !s.workspaceId);
    groups.push({
      id: 'unassigned',
      name: '本机历史 / 未分类',
      path: null,
      isUnassigned: true,
      workspace: null,
      sessions: unassignedSessions,
    });

    return { groups, sessions };
  }

  private spawnSessionAdapter(agyCfg: AgyConfig, cwd: string, sessionId?: string): AcpAdapter {
    let workerRef: ManagedWorker | undefined;
    const adapter = new AcpAdapter({
      binPath: agyCfg.binPath,
      args: this.buildSpawnArgs(agyCfg, sessionId),
      cwd,
      proxyEnv: agyCfg.proxyEnv,
      extraEnv: this.buildAutoCompactEnv(agyCfg),
      onEvent: (sid, event) => {
        if (this.hub.hasSession(sid)) {
          this.hub.publish(sid, event);
        } else {
          const queue = this.earlyEvents.get(sid) ?? [];
          if (queue.length < 50) {
            queue.push(event);
            this.earlyEvents.set(sid, queue);
          }
        }
      },
      onSessionInfo: (sid, info) => {
        if (this.hub.hasSession(sid) && info.title && !this.titleOverridesCache.has(sid)) {
          this.hub.updateSessionMeta(sid, { title: info.title });
        }
      },
      onExit: ({ code, signal, stderr }) => {
        if (workerRef) {
          this.handleWorkerExit(workerRef, code, signal, stderr);
        }
      },
    });
    // Helper so exit callback can locate worker once registered
    (adapter as unknown as { __attachWorker?: (w: ManagedWorker) => void }).__attachWorker = (
      w: ManagedWorker,
    ) => {
      workerRef = w;
    };
    return adapter;
  }

  private attachWorkerRef(adapter: AcpAdapter, worker: ManagedWorker): void {
    const fn = (adapter as unknown as { __attachWorker?: (w: ManagedWorker) => void })
      .__attachWorker;
    fn?.(worker);
  }

  private handleWorkerExit(
    worker: ManagedWorker,
    code: number | null,
    signal: NodeJS.Signals | null,
    stderr: string[],
  ): void {
    if (worker.closing || this.shuttingDown) {
      return;
    }
    if (this.workers.get(worker.sessionId) === worker) {
      this.workers.delete(worker.sessionId);
    }
    const authErr = isAuthFailure(null, stderr);
    const tail = stderr.slice(-3).join(' | ');
    const reason = authErr
      ? 'Antigravity 登录态失效，请在本机执行 agy acp --login 后重试'
      : `ACP worker 异常退出 (code=${code ?? 'null'}, signal=${signal ?? 'none'})${tail ? `: ${tail}` : ''}`;

    if (authErr) {
      this.healthState = {
        ...this.healthState,
        authHealthy: false,
        authErrorMessage: reason,
      };
    }

    worker.inFlight = null;
    worker.queue = [];
    worker.nextOverride = null;
    this.publishQueue(worker.sessionId, worker);

    this.hub.publish(worker.sessionId, {
      type: 'session_error',
      message: reason,
      isAuthError: authErr,
      recoverable: true,
    });
  }

  private drainEarlyEvents(sessionId: string): void {
    const queued = this.earlyEvents.get(sessionId);
    if (!queued) return;
    this.earlyEvents.delete(sessionId);
    for (const ev of queued) {
      this.hub.publish(sessionId, ev);
    }
  }

  /**
   * Applies the configured session defaults (model / thought level / mode) right
   * after `session/new`. The ACP protocol has no "initial config" parameter, so
   * this is the only way a new session can start on a non-default value.
   */
  private async applySessionDefaults(
    adapter: AcpAdapter,
    setup: { sessionId: string; configOptions: ConfigOption[] },
  ): Promise<ConfigOption[]> {
    const config = await this.configStore.load();
    const sessionOverrides = config.sessionConfigs?.[setup.sessionId] ?? {};
    const globalDefaults = config.sessionDefaults ?? {};
    const defaults = { ...globalDefaults, ...sessionOverrides };
    if (Object.keys(defaults).length === 0) return setup.configOptions;

    // Switching the model resets the thinking level to that model's own
    // default, so the model must be applied first and the thinking level
    // afterwards (once the server has reconciled the model change).
    const order = ['model', 'thought_level', 'mode'];
    const entries = Object.entries(defaults).sort(
      (a, b) => order.indexOf(a[0]) - order.indexOf(b[0]),
    );

    let current = setup.configOptions;
    let appliedModel = false;
    for (const [configId, value] of entries) {
      const known = current.find((opt) => opt.id === configId);
      if (!known) continue;
      if (known.currentValue === value) continue;
      const allowed = known.options.some((opt) => opt.value === value);
      if (!allowed) continue;
      if (appliedModel && configId === 'thought_level') {
        await this.delay(400);
      }
      try {
        current = await adapter.setConfigOption({
          sessionId: setup.sessionId,
          configId,
          value,
        });
        if (configId === 'model') appliedModel = true;
      } catch (err) {
        console.warn(
          `[SessionManager] Failed to apply session config ${configId}=${value}:`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    // Some model families reset the thinking level asynchronously after the
    // model switch. Re-apply it once so the requested level wins.
    const wantedThought = defaults.thought_level;
    if (wantedThought) {
      const applied = current.find((opt) => opt.id === 'thought_level');
      if (
        applied &&
        applied.currentValue !== wantedThought &&
        applied.options.some((opt) => opt.value === wantedThought)
      ) {
        await this.delay(800);
        try {
          current = await adapter.setConfigOption({
            sessionId: setup.sessionId,
            configId: 'thought_level',
            value: wantedThought,
          });
        } catch {
          /* keep the previous value */
        }
      }
    }
    return current;
  }

  private async persistSessionConfigFromOptions(
    sessionId: string,
    options: ConfigOption[],
  ): Promise<void> {
    if (!sessionId || !options || options.length === 0) return;
    const sessionOpts: Record<string, string> = {};
    for (const opt of options) {
      if (opt.id && opt.currentValue) {
        sessionOpts[opt.id] = opt.currentValue;
      }
    }
    if (Object.keys(sessionOpts).length === 0) return;

    try {
      await this.configStore.update((current) => {
        const sessionConfigs = { ...current.sessionConfigs };
        sessionConfigs[sessionId] = {
          ...sessionConfigs[sessionId],
          ...sessionOpts,
        };
        return {
          ...current,
          sessionConfigs,
        };
      });
    } catch (err) {
      console.warn(
        `[SessionManager] Failed to persist session config for ${sessionId}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      timer.unref?.();
    });
  }

  async createSession(params: {
    workspaceId: string;
    additionalDirectories?: string[];
  }): Promise<SessionSnapshot> {
    const workspace = await this.workspaceRegistry.getWorkspace(params.workspaceId);
    const extraDirs = params.additionalDirectories ?? [];
    const resolvedExtras =
      extraDirs.length > 0 ? await this.workspaceRegistry.validateAdditionalDirs(extraDirs) : [];

    const agyCfg = await this.getEffectiveAgyConfig();
    const adapter = this.spawnSessionAdapter(agyCfg, workspace.path);
    this.inFlightAdapters.add(adapter);
    let createdSessionId: string | null = null;

    try {
      const initRes = await adapter.initialize();
      this.healthState = {
        ...this.healthState,
        agentInfo: initRes.agentInfo,
        protocolVersion: initRes.protocolVersion,
        agentCapabilities: initRes.agentCapabilities,
      };

      const setup = await adapter.newSession({
        cwd: workspace.path,
        additionalDirectories: resolvedExtras,
      });
      createdSessionId = setup.sessionId;
      this.healthState = {
        ...this.healthState,
        authHealthy: true,
        authErrorMessage: undefined,
      };

      if (setup.configOptions.length > 0) {
        this.configOptionCatalog = setup.configOptions;
      }

      if (resolvedExtras.length > 0) {
        await this.workspaceRegistry.setSessionAdditionalDirs(setup.sessionId, resolvedExtras);
      }
      await this.workspaceRegistry.bindSessionToWorkspace(setup.sessionId, workspace.id);

      this.hub.ensureSession({
        sessionId: setup.sessionId,
        workspaceId: workspace.id,
        cwd: workspace.path,
        additionalDirectories: resolvedExtras,
        title: '',
      });

      const worker: ManagedWorker = {
        sessionId: setup.sessionId,
        adapter,
        lastActivityAt: this.now(),
        startedAt: this.now(),
        closing: false,
        turnPromise: null,
        inFlight: null,
        queue: [],
        nextOverride: null,
      };
      this.attachWorkerRef(adapter, worker);
      this.workers.set(setup.sessionId, worker);
      this.inFlightAdapters.delete(adapter);

      const configOptions = await this.applySessionDefaults(adapter, setup);
      if (configOptions.length > 0) {
        this.hub.publish(setup.sessionId, {
          type: 'config_updated',
          configOptions,
        });
        await this.persistSessionConfigFromOptions(setup.sessionId, configOptions);
      }
      this.drainEarlyEvents(setup.sessionId);

      return this.hub.getSnapshot(setup.sessionId)!;
    } catch (err) {
      this.inFlightAdapters.delete(adapter);
      if (createdSessionId) {
        this.earlyEvents.delete(createdSessionId);
      }
      const stderr = adapter.getStderrLines();
      if (isAuthFailure(err, stderr)) {
        this.healthState = {
          ...this.healthState,
          authHealthy: false,
          authErrorMessage: err instanceof Error ? err.message : String(err),
        };
      }
      await adapter.dispose();
      throw err;
    }
  }

  private async loadSessionLocked(
    sessionId: string,
    fallbackWorkspaceId?: string,
    options?: { forceWorker?: boolean },
  ): Promise<SessionSnapshot> {
    const existingWorker = this.workers.get(sessionId);
    const existingSnap = this.hub.getSnapshot(sessionId);
    if (existingWorker && existingWorker.adapter.isRunning() && existingSnap && existingSnap.status !== 'error') {
      existingWorker.lastActivityAt = this.now();
      return existingSnap;
    }

    if (existingWorker) {
      existingWorker.closing = true;
      // The queue belongs to the worker being replaced: drop it explicitly so
      // the client does not keep listing messages the new worker will never send.
      existingWorker.inFlight = null;
      existingWorker.queue = [];
      existingWorker.nextOverride = null;
      this.publishQueue(sessionId, existingWorker);
      this.workers.delete(sessionId);
      await existingWorker.adapter.dispose();
    }

    let workspaceId = await this.workspaceRegistry.getWorkspaceIdForSession(sessionId);
    if (!workspaceId && fallbackWorkspaceId) {
      await this.workspaceRegistry.bindSessionToWorkspace(sessionId, fallbackWorkspaceId);
      workspaceId = fallbackWorkspaceId;
    }

    const allowedRoots = await this.workspaceRegistry.getAllowedRoots();
    const cached = this.sessionListCache.get(sessionId);
    let cwd: string | null = null;
    if (workspaceId) {
      try {
        const ws = await this.workspaceRegistry.getWorkspace(workspaceId);
        // PRD 2: session/list without cwd fills startup dir; prefer bound workspace path
        cwd = await this.validatePathInAllowedRoots(ws.path, allowedRoots);
      } catch {
        workspaceId = null;
      }
    }
    if (!cwd) {
      cwd = await this.validatePathInAllowedRoots(cached?.cwd, allowedRoots);
    }
    if (!cwd) {
      cwd = await this.getDefaultFallbackCwd(allowedRoots);
    }

    const storedExtras = await this.workspaceRegistry.getSessionAdditionalDirs(sessionId);
    const rawExtras =
      storedExtras.length > 0 ? storedExtras : (cached?.additionalDirectories ?? []);
    const additionalDirectories = await this.filterValidAdditionalDirs(rawExtras, allowedRoots);

    const configSnapshot = await this.configStore.load();
    const overrides = configSnapshot.sessionTitleOverrides ?? {};
    const overrideTitle = Object.hasOwn(overrides, sessionId) ? overrides[sessionId] : undefined;
    if (overrideTitle) {
      this.titleOverridesCache.set(sessionId, overrideTitle);
    }

    if (!options?.forceWorker && !existingWorker) {
      const listUpdatedMs = cached?.updatedAt ? Date.parse(cached.updatedAt) : Number.NaN;
      if (existingSnap && existingSnap.isLoaded && existingSnap.status !== 'error') {
        const memUpdatedMs = existingSnap.updatedAt
          ? Date.parse(existingSnap.updatedAt)
          : Number.NaN;
        if (Number.isNaN(listUpdatedMs) || (!Number.isNaN(memUpdatedMs) && listUpdatedMs <= memUpdatedMs)) {
          if (this.configOptionCatalog.length > 0) {
            const merged = mergeConfigOptionsWithCatalog(
              existingSnap.configOptions,
              this.configOptionCatalog,
            );
            this.hub.publish(sessionId, {
              type: 'config_updated',
              configOptions: merged,
            });
            return this.hub.getSnapshot(sessionId) ?? existingSnap;
          }
          return existingSnap;
        }
      }
      const cachedDisk = await this.snapshotCache.read(sessionId);
      if (cachedDisk) {
        const diskUpdatedMs = Date.parse(cachedDisk.cachedUpdatedAt);
        if (
          Number.isNaN(listUpdatedMs) ||
          (!Number.isNaN(diskUpdatedMs) && listUpdatedMs <= diskUpdatedMs)
        ) {
          const mergedOptions = mergeConfigOptionsWithCatalog(
            cachedDisk.snapshot.configOptions,
            this.configOptionCatalog,
          );
          return this.hub.restoreSnapshot(
            {
              ...cachedDisk.snapshot,
              workspaceId,
              cwd,
              additionalDirectories,
              title: overrideTitle || cached?.title || cachedDisk.snapshot.title,
              configOptions: mergedOptions,
            },
            {
              stepBaseline: configSnapshot.sessionStepCounts?.[sessionId] ?? 0,
            },
          );
        }
      }
    }

    const agyCfg = await this.getEffectiveAgyConfig();
    const adapter = this.spawnSessionAdapter(agyCfg, cwd, sessionId);
    this.inFlightAdapters.add(adapter);

    try {
      await adapter.initialize();
      this.hub.ensureSession({
        sessionId,
        workspaceId,
        cwd,
        additionalDirectories,
        title: overrideTitle || cached?.title || '会话',
        updatedAt: cached?.updatedAt ?? new Date().toISOString(),
      });

      const worker: ManagedWorker = {
        sessionId,
        adapter,
        lastActivityAt: this.now(),
        startedAt: this.now(),
        closing: false,
        turnPromise: null,
        inFlight: null,
        queue: [],
        nextOverride: null,
      };
      this.attachWorkerRef(adapter, worker);
      this.workers.set(sessionId, worker);
      this.inFlightAdapters.delete(adapter);

      this.hub.beginHydration(sessionId);
      let setup;
      try {
        try {
          setup = await adapter.loadSession({
            sessionId,
            cwd,
            additionalDirectories,
          });
        } catch (loadErr) {
          const msg = loadErr instanceof Error ? loadErr.message : '';
          if (/method not found|-32601|unsupported/i.test(msg)) {
            setup = await adapter.resumeSession({
              sessionId,
              cwd,
              additionalDirectories,
            });
          } else {
            throw loadErr;
          }
        }
      } finally {
        this.hub.endHydration(sessionId, {
          stepBaseline: configSnapshot.sessionStepCounts?.[sessionId] ?? 0,
        });
        this.persistStepCount(sessionId);
      }

      if (setup.configOptions.length > 0) {
        this.configOptionCatalog = setup.configOptions;
        const configOptions = await this.applySessionDefaults(adapter, {
          sessionId,
          configOptions: setup.configOptions,
        });
        this.hub.publish(sessionId, {
          type: 'config_updated',
          configOptions,
        });
        await this.persistSessionConfigFromOptions(sessionId, configOptions);
      }
      this.drainEarlyEvents(sessionId);
      this.healthState = {
        ...this.healthState,
        authHealthy: true,
        authErrorMessage: undefined,
      };

      const finalSnap = this.hub.getSnapshot(sessionId)!;
      void this.snapshotCache.write(finalSnap);
      return finalSnap;
    } catch (err) {
      this.inFlightAdapters.delete(adapter);
      this.earlyEvents.delete(sessionId);
      const worker = this.workers.get(sessionId);
      if (worker?.adapter === adapter) {
        worker.closing = true;
        this.workers.delete(sessionId);
      }
      const stderr = adapter.getStderrLines();
      if (isAuthFailure(err, stderr)) {
        this.healthState = {
          ...this.healthState,
          authHealthy: false,
          authErrorMessage: err instanceof Error ? err.message : String(err),
        };
      }
      await adapter.dispose();
      throw err;
    }
  }

  async loadSession(sessionId: string, fallbackWorkspaceId?: string): Promise<SessionSnapshot> {
    validateSessionId(sessionId);
    return this.runSessionOp(sessionId, () =>
      this.loadSessionLocked(sessionId, fallbackWorkspaceId),
    );
  }

  async sendPrompt(
    sessionId: string,
    input: {
      text: string;
      files?: string[];
      images?: Array<{ mimeType: string; data: string; name?: string }>;
    },
    mode: PromptMode = 'now',
  ): Promise<{ messageId: string }> {
    validateSessionId(sessionId);

    return this.runSessionOp(sessionId, async () => {
      let worker = this.workers.get(sessionId);
      if (!worker || !worker.adapter.isRunning()) {
        await this.loadSessionLocked(sessionId, undefined, { forceWorker: true });
        worker = this.workers.get(sessionId);
      }
      const snapshot = this.hub.getSnapshot(sessionId);
      if (!worker || !snapshot) {
        throw new NotFoundError(`Session not loaded: ${sessionId}`);
      }

      // Only a plain send is refused while the session is busy. Queuing and
      // interrupting stay available, including while an approval is pending.
      if (mode === 'now') {
        // The approval-specific message is more actionable than the generic
        // "busy" one, so it wins when a running turn happens to be waiting for
        // approval.
        if (snapshot.status === 'awaiting_permission') {
          throw new ConflictError('当前有待审批的工具请求，请先完成审批后再发送消息');
        }
        if (worker.inFlight) {
          throw new ConflictError('当前会话正在生成中，请等待完成或点击停止');
        }
        // A pending interrupt is the message the user wants the agent to see
        // next: a plain send may not jump ahead of it.
        if (worker.nextOverride) {
          throw new ConflictError(
            '当前会话有待发送的打断消息，请用「排队发送」或「打断并发送」将其发出',
          );
        }
        if (snapshot.status === 'error') {
          throw new ConflictError('当前会话处于异常状态，请先点击恢复会话');
        }
      }

      const prepared = await this.preparePromptInput(snapshot, input);
      const messageId = `user-${crypto.randomUUID()}`;
      const item: QueuedPrompt = {
        messageId,
        text: prepared.text,
        files: prepared.promptFiles,
        images: prepared.promptImages,
        displayFiles: prepared.displayFiles,
        displayImages: prepared.displayImages,
        enqueuedAt: new Date().toISOString(),
      };

      if (mode === 'interrupt') {
        // The interrupt is the user's escape hatch: it must never fail because
        // the queue is full, so it goes into the dedicated one-slot override
        // instead of the capped FIFO queue.
        if (worker.nextOverride) {
          // A previous correction is still pending: keep it (nothing is
          // dropped) by moving it to the front of the FIFO queue, so the
          // dispatch order stays newest correction first.
          worker.queue.unshift(worker.nextOverride);
        }
        worker.nextOverride = item;
        this.publishQueue(sessionId, worker);
        if (worker.inFlight) {
          try {
            await worker.adapter.cancel(sessionId);
          } catch (err) {
            // The message stays queued: the running turn still ends and the
            // override is dispatched then. The session must not be flipped into
            // the error state — it is healthy, only busy — and a dead agent is
            // already reported by the worker-exit handler.
            console.warn(
              '[SessionManager] Failed to cancel the running turn for an interrupt:',
              err instanceof Error ? err.message : err,
            );
          }
        } else {
          this.dispatchNext(worker, sessionId);
        }
        return { messageId };
      }

      if (mode === 'queue') {
        if (worker.queue.length >= MAX_QUEUED_PROMPTS) {
          throw new ValidationError(`最多排队 ${MAX_QUEUED_PROMPTS} 条消息，请等待当前轮结束`);
        }
        worker.queue.push(item);
        this.publishQueue(sessionId, worker);
        if (!worker.inFlight) {
          this.dispatchNext(worker, sessionId);
        }
        return { messageId };
      }

      this.dispatchPrompt(worker, sessionId, item);
      return { messageId };
    });
  }

  /** Validates the draft and snapshots its file/image payload so queued messages stay valid. */
  private async preparePromptInput(
    snapshot: SessionSnapshot,
    input: {
      text: string;
      files?: string[];
      images?: Array<{ mimeType: string; data: string; name?: string }>;
    },
  ): Promise<{
    text: string;
    promptFiles: PromptAttachmentFile[];
    promptImages: PromptAttachmentImage[];
    displayFiles: ChatAttachmentFile[];
    displayImages: ChatAttachmentImage[];
  }> {
    const text = typeof input.text === 'string' ? input.text : '';
    const rawFilePaths = Array.isArray(input.files) ? input.files : [];
    const filePaths = Array.from(new Set(rawFilePaths));
    const rawImages = Array.isArray(input.images) ? input.images : [];

    if (filePaths.length > MAX_PROMPT_FILES) {
      throw new ValidationError(`Too many attached files (max ${MAX_PROMPT_FILES})`);
    }
    if (rawImages.length > MAX_PROMPT_IMAGES) {
      throw new ValidationError(`Too many attached images (max ${MAX_PROMPT_IMAGES})`);
    }
    if (!text.trim() && filePaths.length === 0 && rawImages.length === 0) {
      throw new ValidationError('Prompt must include text, files, or images');
    }

    const allowedFileRoots = [snapshot.cwd, ...snapshot.additionalDirectories];
    const promptFiles: PromptAttachmentFile[] = [];
    const displayFiles: ChatAttachmentFile[] = [];

    for (const filePath of filePaths) {
      const res = await readSafeTextFile(filePath, allowedFileRoots, MAX_EMBEDDED_FILE_BYTES);
      promptFiles.push({ resolvedPath: res.resolvedPath, content: res.content });
      displayFiles.push({
        path: res.resolvedPath,
        name: path.basename(res.resolvedPath),
        size: res.size,
      });
    }

    const promptImages: PromptAttachmentImage[] = [];
    const displayImages: ChatAttachmentImage[] = [];

    for (const img of rawImages) {
      if (!ALLOWED_IMAGE_MIMES.has(img.mimeType)) {
        throw new ValidationError(`Unsupported image MIME type: ${img.mimeType}`);
      }
      const cleanBase64 = img.data.replace(/^data:[^;]+;base64,/, '').trim();
      if (cleanBase64.length === 0) {
        throw new ValidationError('Image data cannot be empty');
      }
      if (cleanBase64.length > MAX_IMAGE_BASE64_CHARS) {
        throw new FileTooLargeError('Image exceeds 5 MB limit');
      }
      const byteLength = Buffer.from(cleanBase64, 'base64').byteLength;
      if (byteLength === 0) {
        throw new ValidationError('Image data cannot be empty');
      }
      if (byteLength > MAX_IMAGE_BYTES) {
        throw new FileTooLargeError(`Image exceeds 5 MB limit (${byteLength} bytes)`);
      }
      promptImages.push({ mimeType: img.mimeType, data: cleanBase64 });
      displayImages.push({
        mimeType: img.mimeType,
        data: cleanBase64,
        name: img.name,
      });
    }

    return { text, promptFiles, promptImages, displayFiles, displayImages };
  }

  /** Sends one prompt to the agent. The single place where the agent is contacted. */
  private dispatchPrompt(worker: ManagedWorker, sessionId: string, item: QueuedPrompt): void {
    worker.lastActivityAt = this.now();
    worker.inFlight = {
      messageId: item.messageId,
      startedAt: this.now(),
      isCompact: item.text.trim().startsWith('/compact'),
    };

    this.hub.publish(sessionId, {
      type: 'user_message',
      messageId: item.messageId,
      text: item.text,
      files: item.displayFiles.length > 0 ? item.displayFiles : undefined,
      images: item.displayImages.length > 0 ? item.displayImages : undefined,
      timestamp: item.enqueuedAt,
    });
    this.hub.publish(sessionId, { type: 'status_changed', status: 'running' });

    const snapshot = this.hub.getSnapshot(sessionId);
    const modelOption = snapshot?.configOptions.find((opt) => opt.id === 'model');
    if (modelOption?.currentValue) {
      this.hub.publish(sessionId, { type: 'model_used', modelId: modelOption.currentValue });
    }

    const activeWorker = worker;
    const turnPromise = activeWorker.adapter
      .prompt({
        sessionId,
        text: item.text,
        files: item.files,
        images: item.images,
      })
      .then((res) => {
        activeWorker.lastActivityAt = this.now();
        this.handlePromptResponse(activeWorker, sessionId, res.stopReason);
      })
      .catch((err) => {
        if (activeWorker.closing || this.shuttingDown) {
          return;
        }
        if (this.workers.get(sessionId) === activeWorker) {
          const stderr = activeWorker.adapter.getStderrLines();
          const authErr = isAuthFailure(err, stderr);
          if (authErr) {
            this.healthState = {
              ...this.healthState,
              authHealthy: false,
              authErrorMessage: err instanceof Error ? err.message : String(err),
            };
          }
          // A failed prompt must not strand the queue: only the failed prompt
          // is gone, the queued messages are kept and stay dispatchable
          // (`queue` / `interrupt` remain available in the error state). The
          // queue is cleared when the session is recovered or the worker exits.
          activeWorker.inFlight = null;
          // The worker exiting reports why it died ("exited with code 42");
          // the transport only knows that the connection closed. Whichever
          // arrives first, the specific reason has to survive, so a generic
          // close error never replaces a reason that is already recorded.
          if (this.hub.getSnapshot(sessionId)?.error) {
            return;
          }
          this.hub.publish(sessionId, {
            type: 'session_error',
            message: err instanceof Error ? err.message : String(err),
            isAuthError: authErr,
            recoverable: true,
          });
        }
      })
      .finally(() => {
        if (activeWorker.turnPromise === turnPromise) {
          activeWorker.turnPromise = null;
        }
      });

    activeWorker.turnPromise = turnPromise;
  }

  /** Sends the next queued message, or marks the session idle when the queue is empty. */
  private dispatchNext(worker: ManagedWorker, sessionId: string): void {
    // The interrupt override always wins: it is the message the user wants
    // the agent to see next.
    const override = worker.nextOverride;
    worker.nextOverride = null;
    const next = override ?? worker.queue.shift();
    if (!next) {
      this.hub.publish(sessionId, { type: 'status_changed', status: 'idle' });
      this.publishQueue(sessionId, worker);
      return;
    }
    this.publishQueue(sessionId, worker);
    this.dispatchPrompt(worker, sessionId, next);
  }

  /**
   * The one and only turn boundary: the agent's prompt response.
   * A premature `end_turn` can only happen for a prompt we already replaced,
   * and we never keep two prompts in flight, so this is always the real end.
   *
   * The worker captured at dispatch time is checked against the session's current
   * worker: if it was replaced (recovery, reload) or closed in the meantime, the
   * response is stale and must not publish anything for the session.
   */
  private handlePromptResponse(
    worker: ManagedWorker,
    sessionId: string,
    stopReason: string,
  ): void {
    const current = this.workers.get(sessionId);
    if (worker.closing || current !== worker) {
      // The turn this response belongs to is dead. Another worker may already
      // own the session, so the safest thing is to touch nothing at all.
      // Only when no worker owns the session any more do we release a status
      // that would otherwise stay `running` forever.
      if (!current && this.hub.getSnapshot(sessionId)?.status === 'running') {
        this.hub.publish(sessionId, { type: 'status_changed', status: 'idle' });
      }
      return;
    }
    const finishedPrompt = worker.inFlight;
    worker.inFlight = null;
    this.hub.publish(sessionId, { type: 'turn_completed', stopReason });
    this.persistStepCount(sessionId);
    const snapAfterTurn = this.hub.getSnapshot(sessionId);
    if (snapAfterTurn) {
      void this.snapshotCache.write(snapAfterTurn);
    }
    if (worker.nextOverride || worker.queue.length > 0) {
      this.dispatchNext(worker, sessionId);
    } else if (stopReason === 'end_turn' && !finishedPrompt?.isCompact) {
      void this.maybeAutoCompactAtTurnEnd(worker, sessionId);
    } else {
      this.hub.publish(sessionId, { type: 'status_changed', status: 'idle' });
    }
  }

  /**
   * Silently triggers `/compact` after a completed turn when the session's
   * context usage reaches the configured auto-compact threshold. Waiting until
   * `end_turn` avoids interrupting multi-step tool chains mid-flight.
   */
  private async maybeAutoCompactAtTurnEnd(
    worker: ManagedWorker,
    sessionId: string,
  ): Promise<void> {
    const finishIdle = () => {
      if (this.workers.get(sessionId) === worker && !worker.closing && !worker.inFlight) {
        this.hub.publish(sessionId, { type: 'status_changed', status: 'idle' });
      }
    };

    try {
      const snapshotBefore = this.hub.getSnapshot(sessionId);
      const usageBefore = snapshotBefore?.usage;
      if (!usageBefore || usageBefore.used <= 0) {
        finishIdle();
        return;
      }

      const fileCfg = await this.configStore.load();
      if (
        this.shuttingDown ||
        worker.closing ||
        this.workers.get(sessionId) !== worker ||
        worker.inFlight
      ) {
        return;
      }
      if (worker.nextOverride || worker.queue.length > 0) {
        this.dispatchNext(worker, sessionId);
        return;
      }

      const overrideRaw =
        fileCfg.agy.autoCompactOverride ?? this.runtimeConfig.agy.autoCompactOverride ?? '';
      const latestUsage = this.hub.getSnapshot(sessionId)?.usage ?? usageBefore;
      const threshold = resolveAutoCompactThresholdTokens(overrideRaw, latestUsage.size);
      if (threshold === null || latestUsage.used < threshold) {
        finishIdle();
        return;
      }

      this.dispatchPrompt(worker, sessionId, {
        messageId: `auto-compact-${crypto.randomUUID()}`,
        text: '/compact',
        files: [],
        images: [],
        displayFiles: [],
        displayImages: [],
        enqueuedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.warn(
        '[SessionManager] Turn-end auto-compact check failed:',
        err instanceof Error ? err.message : err,
      );
      finishIdle();
    }
  }

  private publishQueue(sessionId: string, worker: ManagedWorker): void {
    // The tray shows the pending messages in dispatch order: the interrupt
    // override first, then the FIFO queue.
    const prompts = worker.nextOverride
      ? [worker.nextOverride, ...worker.queue]
      : worker.queue;
    this.hub.publish(sessionId, {
      type: 'queue_updated',
      prompts: prompts.map((q) => ({
        messageId: q.messageId,
        text: q.text,
        files: q.displayFiles.length > 0 ? q.displayFiles : undefined,
        images: q.displayImages.length > 0 ? q.displayImages : undefined,
        enqueuedAt: q.enqueuedAt,
      })),
    });
  }

  /**
   * Awaits the turn that is in flight at call time (the single prompt currently
   * held by the agent). It does NOT wait for the whole queue to drain: queued
   * follow-up turns are dispatched after this promise resolves and keep running
   * afterwards.
   */
  async waitForTurn(sessionId: string): Promise<void> {
    const worker = this.workers.get(sessionId);
    if (worker?.turnPromise) {
      await worker.turnPromise;
    }
  }

  respondPermission(sessionId: string, requestId: string, optionId: string): void {
    validateSessionId(sessionId);
    const worker = this.workers.get(sessionId);
    if (!worker || !worker.adapter.isRunning()) {
      throw new NotFoundError(`Session worker is not active: ${sessionId}`);
    }
    const ok = worker.adapter.respondPermission(requestId, optionId);
    if (!ok) {
      throw new NotFoundError(`Pending permission request not found: ${requestId}`);
    }
    worker.lastActivityAt = this.now();
  }

  async setConfig(sessionId: string, configId: string, value: string): Promise<ConfigOption[]> {
    validateSessionId(sessionId);
    return this.runSessionOp(sessionId, async () => {
      let worker = this.workers.get(sessionId);
      if (!worker || !worker.adapter.isRunning()) {
        await this.loadSessionLocked(sessionId, undefined, { forceWorker: true });
        worker = this.workers.get(sessionId);
      }
      if (!worker || !worker.adapter.isRunning()) {
        throw new NotFoundError(`Session worker is not active: ${sessionId}`);
      }
      worker.lastActivityAt = this.now();
      const updated = await worker.adapter.setConfigOption({ sessionId, configId, value });
      this.hub.publish(sessionId, {
        type: 'config_updated',
        configOptions: updated,
      });
      await this.persistSessionConfigFromOptions(sessionId, updated);
      const snap = this.hub.getSnapshot(sessionId);
      if (snap) {
        void this.snapshotCache.write(snap);
      }
      return updated;
    });
  }

  async cancel(sessionId: string): Promise<void> {
    validateSessionId(sessionId);
    const worker = this.workers.get(sessionId);
    if (!worker || !worker.adapter.isRunning()) {
      return;
    }
    worker.lastActivityAt = this.now();
    await worker.adapter.cancel(sessionId);
  }

  /**
   * Removes one pending message from the tray (the interrupt override first,
   * then the FIFO queue).
   */
  async removeQueuedPrompt(sessionId: string, messageId: string): Promise<void> {
    validateSessionId(sessionId);
    return this.runSessionOp(sessionId, async () => {
      const worker = this.workers.get(sessionId);
      if (!worker) {
        throw new NotFoundError(`Session worker is not active: ${sessionId}`);
      }
      if (worker.nextOverride?.messageId === messageId) {
        worker.nextOverride = null;
      } else {
        worker.queue = worker.queue.filter((q) => q.messageId !== messageId);
      }
      this.publishQueue(sessionId, worker);
    });
  }

  /** Removes every pending message from the tray. */
  async clearQueuedPrompts(sessionId: string): Promise<void> {
    validateSessionId(sessionId);
    return this.runSessionOp(sessionId, async () => {
      const worker = this.workers.get(sessionId);
      if (!worker) {
        throw new NotFoundError(`Session worker is not active: ${sessionId}`);
      }
      worker.nextOverride = null;
      worker.queue = [];
      this.publishQueue(sessionId, worker);
    });
  }

  async bindSessionWorkspace(sessionId: string, workspaceId: string): Promise<void> {
    validateSessionId(sessionId);
    await this.runSessionOp(sessionId, async () => {
      await this.workspaceRegistry.bindSessionToWorkspace(sessionId, workspaceId);
      const ws = await this.workspaceRegistry.getWorkspace(workspaceId);
      const snap = this.hub.getSnapshot(sessionId);
      if (snap) {
        const cwdChanged = snap.cwd !== ws.path;
        this.hub.updateSessionMeta(sessionId, {
          workspaceId: ws.id,
          cwd: ws.path,
        });
        if (cwdChanged && this.workers.has(sessionId) && snap.status === 'idle') {
          await this.closeSessionLocked(sessionId);
          await this.loadSessionLocked(sessionId, ws.id, { forceWorker: true });
        }
      }
    });
  }

  async updateAdditionalDirectories(sessionId: string, dirs: string[]): Promise<SessionSnapshot | null> {
    validateSessionId(sessionId);
    return this.runSessionOp(sessionId, async () => {
      const snap = this.hub.getSnapshot(sessionId);
      if (snap && (snap.status === 'running' || snap.status === 'awaiting_permission')) {
        throw new ConflictError('会话正在运行中，请等待当前任务结束后再修改附加目录');
      }

      const resolved = await this.workspaceRegistry.setSessionAdditionalDirs(sessionId, dirs);
      this.hub.updateSessionMeta(sessionId, { additionalDirectories: resolved });

      if (this.workers.has(sessionId)) {
        await this.closeSessionLocked(sessionId);
        return this.loadSessionLocked(sessionId);
      }
      return this.hub.getSnapshot(sessionId) ?? null;
    });
  }

  async recoverSession(sessionId: string): Promise<SessionSnapshot> {
    validateSessionId(sessionId);
    return this.runSessionOp(sessionId, async () => {
      const existing = this.workers.get(sessionId);
      if (existing) {
        existing.closing = true;
        // The queue belongs to the worker being replaced: drop it explicitly so
        // the client does not keep listing messages the new worker will never send.
        existing.inFlight = null;
        existing.queue = [];
        existing.nextOverride = null;
        this.publishQueue(sessionId, existing);
        this.workers.delete(sessionId);
        await existing.adapter.dispose();
      }
      return this.loadSessionLocked(sessionId, undefined, { forceWorker: true });
    });
  }

  private async closeSessionLocked(sessionId: string): Promise<void> {
    this.earlyEvents.delete(sessionId);
    const worker = this.workers.get(sessionId);
    if (worker) {
      worker.closing = true;
      worker.inFlight = null;
      worker.queue = [];
      worker.nextOverride = null;
      this.publishQueue(sessionId, worker);
      this.workers.delete(sessionId);
      try {
        await Promise.race([
          worker.adapter.closeSession(sessionId),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      } catch {
        // Best-effort protocol close before terminating worker process
      }
      await worker.adapter.dispose();
    }
    if (!this.workers.has(sessionId)) {
      this.hub.removeSession(sessionId);
    }
  }

  async closeSession(sessionId: string): Promise<void> {
    validateSessionId(sessionId);
    return this.runSessionOp(sessionId, () => this.closeSessionLocked(sessionId));
  }

  async renameSession(sessionId: string, title: string): Promise<string> {
    validateSessionId(sessionId);
    const updatedTitle = await this.workspaceRegistry.setSessionTitle(sessionId, title);
    this.titleOverridesCache.set(sessionId, updatedTitle);
    if (this.hub.hasSession(sessionId)) {
      this.hub.updateSessionMeta(sessionId, { title: updatedTitle });
    }
    return updatedTitle;
  }

  async setSessionArchived(sessionId: string, archived: boolean): Promise<void> {
    validateSessionId(sessionId);
    if (archived) {
      await this.closeSession(sessionId);
      void this.snapshotCache.delete(sessionId);
    }
    await this.workspaceRegistry.setSessionsArchived([sessionId], archived);
  }

  /** Marks a session as starred (重点会话) so the sidebar filter can isolate it. */
  async setSessionStarred(sessionId: string, starred: boolean): Promise<void> {
    validateSessionId(sessionId);
    await this.workspaceRegistry.setSessionsStarred([sessionId], starred);
  }

  /**
   * Grants or revokes the per-session approval exemption.
   *
   * The flag lives on the worker process, so a loaded session is restarted to
   * pick up the new value; the CLI restores the conversation on `session/load`.
   */
  async setSessionSkipPermissions(sessionId: string, enabled: boolean): Promise<void> {
    validateSessionId(sessionId);
    await this.workspaceRegistry.setSessionsSkipPermissions([sessionId], enabled);
    this.skipPermissionsSessions = enabled
      ? new Set([...this.skipPermissionsSessions, sessionId])
      : new Set([...this.skipPermissionsSessions].filter((id) => id !== sessionId));

    const worker = this.workers.get(sessionId);
    if (!worker) return;
    await this.closeSessionLocked(sessionId);
    await this.loadSessionLocked(sessionId, undefined, { forceWorker: true });
  }

  async deleteWorkspaceAndArchiveSessions(
    workspaceId: string,
  ): Promise<{ archivedSessionIds: string[] }> {
    const ws = await this.workspaceRegistry.getWorkspace(workspaceId);
    if (this.sessionListCache.size === 0) {
      try {
        await this.listSessions();
      } catch {
        // Proceed with cached + mapped sessions if catalog probe is unavailable
      }
    }

    const wsReal = await fs.realpath(ws.path).catch(() => path.resolve(ws.path));
    const config = await this.configStore.load();
    const targetIds = new Set<string>();

    for (const [sid, boundWsId] of Object.entries(config.sessionWorkspaceMap)) {
      if (boundWsId === workspaceId) {
        targetIds.add(sid);
      }
    }

    for (const worker of this.workers.values()) {
      const snap = this.hub.getSnapshot(worker.sessionId);
      if (snap?.workspaceId === workspaceId) {
        targetIds.add(worker.sessionId);
      } else if (snap?.cwd) {
        const snapReal = await fs.realpath(snap.cwd).catch(() => path.resolve(snap.cwd));
        if (snapReal === wsReal) {
          targetIds.add(worker.sessionId);
        }
      }
    }

    for (const entry of this.sessionListCache.values()) {
      if (!entry.cwd) continue;
      const entryReal = await fs.realpath(entry.cwd).catch(() => path.resolve(entry.cwd));
      if (entryReal === wsReal) {
        targetIds.add(entry.sessionId);
      }
    }

    const idsToArchive = Array.from(targetIds);
    for (const sid of idsToArchive) {
      if (this.workers.has(sid) || this.hub.hasSession(sid)) {
        await this.closeSession(sid);
      }
    }

    await this.workspaceRegistry.setSessionsArchived(idsToArchive, true);
    await this.workspaceRegistry.removeWorkspace(workspaceId);
    return { archivedSessionIds: idsToArchive };
  }

  async getSessionRoots(sessionId: string): Promise<string[]> {
    validateSessionId(sessionId);
    const allowedRoots = await this.workspaceRegistry.getAllowedRoots();
    const snap = this.hub.getSnapshot(sessionId);
    if (snap) {
      const validCwd = await this.validatePathInAllowedRoots(snap.cwd, allowedRoots);
      if (!validCwd) {
        throw new SecurityError('Session workspace root is outside allowed roots');
      }
      const validExtras = await this.filterValidAdditionalDirs(
        snap.additionalDirectories,
        allowedRoots,
      );
      return [validCwd, ...validExtras];
    }

    const workspaceId = await this.workspaceRegistry.getWorkspaceIdForSession(sessionId);
    const storedExtras = await this.workspaceRegistry.getSessionAdditionalDirs(sessionId);
    const validExtras = await this.filterValidAdditionalDirs(storedExtras, allowedRoots);

    if (workspaceId) {
      const ws = await this.workspaceRegistry.getWorkspace(workspaceId);
      const validWs = await this.validatePathInAllowedRoots(ws.path, allowedRoots);
      if (!validWs) {
        throw new SecurityError('Workspace root is outside allowed roots');
      }
      return [validWs, ...validExtras];
    }

    const cached = this.sessionListCache.get(sessionId);
    if (cached) {
      const validCachedCwd = await this.validatePathInAllowedRoots(cached.cwd, allowedRoots);
      const fallbackCwd = validCachedCwd ?? (await this.getDefaultFallbackCwd(allowedRoots));
      return [fallbackCwd, ...validExtras];
    }
    throw new NotFoundError(`Session not found: ${sessionId}`);
  }

  async getSessionCwd(sessionId: string): Promise<string> {
    const roots = await this.getSessionRoots(sessionId);
    return roots[0]!;
  }

  /**
   * Everything the console knows about the worker behind one session.
   *
   * A turn that fails usually fails inside the `agy acp` process, not in the
   * console: upstream rejections (region, auth, quota) only show up in that
   * process' own log file. This gathers the worker's state plus the tail of
   * its log so the drawer can explain what happened.
   */
  async getSessionDiagnostics(sessionId: string): Promise<SessionDiagnostics> {
    validateSessionId(sessionId);
    const worker = this.workers.get(sessionId);
    const snapshot = this.hub.getSnapshot(sessionId);
    const timeoutMs = await this.getIdleTimeoutMs();
    const idleTimeoutMinutes = Math.round(timeoutMs / 60_000);

    const running = Boolean(worker) && worker!.adapter.isRunning();
    const lastActivityAt = worker ? new Date(worker.lastActivityAt).toISOString() : null;

    const config: Record<string, string> = {};
    for (const option of snapshot?.configOptions ?? []) {
      config[option.id] = option.currentValue;
    }

    const pid = worker?.adapter.getPid() ?? null;
    const agentLog = pid ? await this.readAgentLogTail(pid) : null;

    return {
      sessionId,
      cwd: snapshot?.cwd ?? '',
      worker: {
        running,
        pid,
        args: worker?.adapter.getSpawnArgs() ?? [],
        spawnedAt: worker ? new Date(worker.startedAt).toISOString() : null,
        lastActivityAt,
        idleTimeoutMinutes,
        stepCount: this.hub.isStepCountingEnabled()
          ? (this.hub.getStepCount(sessionId) ?? 0)
          : undefined,
        reapsInSeconds:
          running && worker && lastActivityAt
            ? Math.max(
                0,
                Math.round((timeoutMs - (this.now() - worker.lastActivityAt)) / 1000),
              )
            : null,
        stderr: worker?.adapter.getStderrLines().slice(-20) ?? [],
      },
      agent: {
        name: this.healthState.agentInfo?.name ?? null,
        version: this.healthState.agentInfo?.version ?? null,
        protocolVersion: this.healthState.protocolVersion,
        authHealthy: this.healthState.authHealthy,
        authErrorMessage: this.healthState.authErrorMessage,
      },
      config,
      lastError: snapshot?.error
        ? {
            message: snapshot.error.message,
            timestamp: snapshot.error.timestamp,
            isAuthError: snapshot.error.isAuthError,
          }
        : null,
      verdict: agentLog?.verdict ?? null,
      agentLog,
    };
  }

  /**
   * The tail of the agent's own log file for one worker process.
   *
   * The agent names its log files `acp-server-<timestamp>-<pid>.log`, so the
   * pid identifies the file. Upstream errors (region, auth) are only written
   * there — the console never sees them otherwise.
   */
  private async readAgentLogTail(
    pid: number,
  ): Promise<(NonNullable<SessionDiagnostics['agentLog']> & { verdict: WorkerVerdict | null }) | null> {
    const logDir = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'log');
    let entries: string[];
    try {
      entries = await fs.readdir(logDir);
    } catch {
      return null;
    }
    const match = entries
      .filter((name) => name.endsWith(`-${pid}.log`))
      .sort()
      .pop();
    if (!match) return null;

    const filePath = path.join(logDir, match);
    let content: string;
    try {
      content = await fs.readFile(filePath, 'utf8');
    } catch {
      return null;
    }
    const lines = content.split('\n').filter((line) => line.trim() !== '');
    // A turn that failed leaves the reason in the last few hundred lines; the
    // startup chatter above it is noise.
    const recent = lines.slice(-300);
    const errors = recent.filter((line) => UPSTREAM_ERROR_LINE.test(line)).slice(-12);
    return {
      path: filePath,
      errors,
      tail: lines.slice(-40),
      verdict: classifyAgentLog(recent),
    };
  }

  async reapIdleWorkers(): Promise<string[]> {
    const timeoutMs = await this.getIdleTimeoutMs();
    const reaped: string[] = [];
    const candidates = Array.from(this.workers.keys());

    for (const sessionId of candidates) {
      const closed = await this.runSessionOp(sessionId, async () => {
        const worker = this.workers.get(sessionId);
        const snap = this.hub.getSnapshot(sessionId);
        if (
          worker &&
          snap &&
          snap.status === 'idle' &&
          this.now() - worker.lastActivityAt >= timeoutMs
        ) {
          await this.closeSessionLocked(sessionId);
          return true;
        }
        return false;
      });
      if (closed) {
        reaped.push(sessionId);
        this.onIdleReap?.(sessionId);
      }
    }
    return reaped;
  }

  async shutdownAll(): Promise<void> {
    this.shuttingDown = true;
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }

    const closePromises = Array.from(this.workers.keys()).map((sid) => this.closeSession(sid));
    const inFlightPromises = Array.from(this.inFlightAdapters).map((adapter) => adapter.dispose());
    this.inFlightAdapters.clear();
    await Promise.allSettled([...closePromises, ...inFlightPromises]);

    if (this.catalogAdapter) {
      await this.catalogAdapter.dispose();
      this.catalogAdapter = null;
    }
  }
}
