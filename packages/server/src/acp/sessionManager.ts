import * as crypto from 'node:crypto';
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
  SessionListItem,
  SessionSnapshot,
  WorkspaceSessionGroup,
} from '@agy-acp/shared';
import type { ConfigStore } from '../config/configStore.js';
import {
  ConflictError,
  FileTooLargeError,
  NotFoundError,
  ValidationError,
} from '../errors.js';
import type { SessionEventHub } from '../hub/sessionEventHub.js';
import { readSafeTextFile, validateSessionId } from '../security/pathGuard.js';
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
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const SERVER_VERSION = '0.1.0';

export interface SessionManagerOptions {
  runtimeConfig: AppConfig;
  spawnArgs?: string[];
  idleCheckIntervalMs?: number;
  now?: () => number;
  onIdleReap?: (sessionId: string) => void;
}

interface ManagedWorker {
  sessionId: string;
  adapter: AcpAdapter;
  lastActivityAt: number;
  closing: boolean;
  turnPromise: Promise<void> | null;
}

interface CachedHealthState {
  agentInfo: NormalizedInitializeResult['agentInfo'];
  protocolVersion: number | null;
  agentCapabilities: Record<string, unknown> | null;
  authHealthy: boolean;
  authErrorMessage?: string;
}

/**
 * Orchestrates isolated per-session `AcpAdapter` worker processes, session lifecycle,
 * crash isolation, idle worker reclamation, and multimodal prompt validation.
 */
export class SessionManager {
  private readonly configStore: ConfigStore;
  private readonly workspaceRegistry: WorkspaceRegistry;
  private readonly hub: SessionEventHub;
  private readonly runtimeConfig: AppConfig;
  private readonly spawnArgs?: string[];
  private readonly now: () => number;
  private readonly onIdleReap?: (sessionId: string) => void;

  private readonly workers = new Map<string, ManagedWorker>();
  private readonly earlyEvents = new Map<string, DomainEvent[]>();
  private readonly sessionListCache = new Map<string, NormalizedSessionListEntry>();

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
    return {
      binPath: this.runtimeConfig.agy.binPath || fileCfg.agy.binPath,
      proxyEnv: {
        ...fileCfg.agy.proxyEnv,
        ...Object.fromEntries(
          Object.entries(this.runtimeConfig.agy.proxyEnv).filter(([, v]) => v && v.trim() !== ''),
        ),
      },
    };
  }

  private async getIdleTimeoutMs(): Promise<number> {
    const fileCfg = await this.configStore.load();
    const minutes =
      this.runtimeConfig.server.idleTimeoutMinutes || fileCfg.server.idleTimeoutMinutes || 30;
    return minutes * 60 * 1000;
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
        args: this.spawnArgs,
        proxyEnv: agyCfg.proxyEnv,
        onExit: () => {
          if (this.catalogAdapter === adapter) {
            this.catalogAdapter = null;
          }
        },
      });
      this.catalogAdapter = adapter;
      const initRes = await adapter.initialize();
      this.healthState = {
        ...this.healthState,
        agentInfo: initRes.agentInfo,
        protocolVersion: initRes.protocolVersion,
        agentCapabilities: initRes.agentCapabilities,
      };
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

    return {
      ok: this.healthState.agentInfo !== null && this.healthState.authHealthy,
      serverVersion: SERVER_VERSION,
      agyBinPath: this.runtimeConfig.agy.binPath,
      agentInfo: this.healthState.agentInfo,
      protocolVersion: this.healthState.protocolVersion,
      agentCapabilities: this.healthState.agentCapabilities,
      authHealthy: this.healthState.authHealthy,
      authErrorMessage: this.healthState.authErrorMessage,
      activeSessionCount: this.workers.size,
      configSummary: {
        host: this.runtimeConfig.server.host,
        port: this.runtimeConfig.server.port,
        idleTimeoutMinutes: this.runtimeConfig.server.idleTimeoutMinutes,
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

    const config = await this.configStore.load();
    const workspaceIds = new Set(config.workspaces.map((w) => w.id));

    const mergedById = new Map<string, SessionListItem>();
    for (const entry of entries) {
      const mappedWsId = config.sessionWorkspaceMap[entry.sessionId];
      const workspaceId = mappedWsId && workspaceIds.has(mappedWsId) ? mappedWsId : null;
      const snap = this.hub.getSnapshot(entry.sessionId);
      const isLoaded = this.workers.has(entry.sessionId) && Boolean(snap);
      const storedExtra = config.sessionAdditionalDirs?.[entry.sessionId];

      mergedById.set(entry.sessionId, {
        sessionId: entry.sessionId,
        workspaceId: snap?.workspaceId ?? workspaceId,
        title: snap?.title ?? entry.title,
        cwd: snap?.cwd ?? entry.cwd,
        updatedAt: snap?.updatedAt ?? entry.updatedAt,
        status: snap?.status ?? 'idle',
        isLoaded,
        pendingPermissionCount: snap?.pendingPermission ? 1 : 0,
        additionalDirectories: snap?.additionalDirectories ?? storedExtra ?? entry.additionalDirectories,
      });
    }

    // Ensure active sessions created in-memory also appear even if session/list lags
    for (const worker of this.workers.values()) {
      if (mergedById.has(worker.sessionId)) continue;
      const snap = this.hub.getSnapshot(worker.sessionId);
      if (!snap) continue;
      mergedById.set(worker.sessionId, {
        sessionId: snap.sessionId,
        workspaceId: snap.workspaceId,
        title: snap.title,
        cwd: snap.cwd,
        updatedAt: snap.updatedAt,
        status: snap.status,
        isLoaded: true,
        pendingPermissionCount: snap.pendingPermission ? 1 : 0,
        additionalDirectories: snap.additionalDirectories,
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

    const groups: WorkspaceSessionGroup[] = config.workspaces.map((ws) => ({
      id: ws.id,
      name: ws.name,
      path: ws.path,
      isUnassigned: false,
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

  private spawnSessionAdapter(agyCfg: AgyConfig, cwd: string): AcpAdapter {
    let workerRef: ManagedWorker | undefined;
    const adapter = new AcpAdapter({
      binPath: agyCfg.binPath,
      args: this.spawnArgs,
      cwd,
      proxyEnv: agyCfg.proxyEnv,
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
        if (this.hub.hasSession(sid)) {
          this.hub.updateSessionMeta(sid, {
            ...(info.title ? { title: info.title } : {}),
          });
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

  async createSession(params: {
    workspaceId: string;
    additionalDirectories?: string[];
  }): Promise<SessionSnapshot> {
    const workspace = await this.workspaceRegistry.getWorkspace(params.workspaceId);
    const agyCfg = await this.getEffectiveAgyConfig();

    const adapter = this.spawnSessionAdapter(agyCfg, workspace.path);
    try {
      const initRes = await adapter.initialize();
      this.healthState = {
        ...this.healthState,
        agentInfo: initRes.agentInfo,
        protocolVersion: initRes.protocolVersion,
        agentCapabilities: initRes.agentCapabilities,
      };

      const extraDirs = params.additionalDirectories ?? [];
      const setup = await adapter.newSession({
        cwd: workspace.path,
        additionalDirectories: extraDirs,
      });
      this.healthState = {
        ...this.healthState,
        authHealthy: true,
        authErrorMessage: undefined,
      };

      const resolvedExtras =
        extraDirs.length > 0
          ? await this.workspaceRegistry.setSessionAdditionalDirs(setup.sessionId, extraDirs)
          : [];
      await this.workspaceRegistry.bindSessionToWorkspace(setup.sessionId, workspace.id);

      this.hub.ensureSession({
        sessionId: setup.sessionId,
        workspaceId: workspace.id,
        cwd: workspace.path,
        additionalDirectories: resolvedExtras,
        title: '新会话',
      });

      const worker: ManagedWorker = {
        sessionId: setup.sessionId,
        adapter,
        lastActivityAt: this.now(),
        closing: false,
        turnPromise: null,
      };
      this.attachWorkerRef(adapter, worker);
      this.workers.set(setup.sessionId, worker);

      if (setup.configOptions.length > 0) {
        this.hub.publish(setup.sessionId, {
          type: 'config_updated',
          configOptions: setup.configOptions,
        });
      }
      this.drainEarlyEvents(setup.sessionId);

      return this.hub.getSnapshot(setup.sessionId)!;
    } catch (err) {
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

    const existingWorker = this.workers.get(sessionId);
    const existingSnap = this.hub.getSnapshot(sessionId);
    if (existingWorker && existingWorker.adapter.isRunning() && existingSnap && existingSnap.status !== 'error') {
      existingWorker.lastActivityAt = this.now();
      return existingSnap;
    }

    if (existingWorker) {
      existingWorker.closing = true;
      this.workers.delete(sessionId);
      await existingWorker.adapter.dispose();
    }

    let workspaceId = await this.workspaceRegistry.getWorkspaceIdForSession(sessionId);
    if (!workspaceId && fallbackWorkspaceId) {
      await this.workspaceRegistry.bindSessionToWorkspace(sessionId, fallbackWorkspaceId);
      workspaceId = fallbackWorkspaceId;
    }

    const cached = this.sessionListCache.get(sessionId);
    let cwd = cached?.cwd;
    if (workspaceId) {
      try {
        const ws = await this.workspaceRegistry.getWorkspace(workspaceId);
        // PRD 2: session/list without cwd fills启动目录; prefer bound workspace path
        cwd = ws.path;
      } catch {
        workspaceId = null;
      }
    }
    if (!cwd) {
      cwd = os.homedir();
    }

    const storedExtras = await this.workspaceRegistry.getSessionAdditionalDirs(sessionId);
    const additionalDirectories =
      storedExtras.length > 0 ? storedExtras : (cached?.additionalDirectories ?? []);

    const agyCfg = await this.getEffectiveAgyConfig();
    const adapter = this.spawnSessionAdapter(agyCfg, cwd);

    try {
      await adapter.initialize();
      this.hub.ensureSession({
        sessionId,
        workspaceId,
        cwd,
        additionalDirectories,
        title: cached?.title || '会话',
        updatedAt: cached?.updatedAt ?? new Date().toISOString(),
      });

      const worker: ManagedWorker = {
        sessionId,
        adapter,
        lastActivityAt: this.now(),
        closing: false,
        turnPromise: null,
      };
      this.attachWorkerRef(adapter, worker);
      this.workers.set(sessionId, worker);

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
        this.hub.endHydration(sessionId);
      }

      if (setup.configOptions.length > 0) {
        this.hub.publish(sessionId, {
          type: 'config_updated',
          configOptions: setup.configOptions,
        });
      }
      this.drainEarlyEvents(sessionId);
      this.healthState = {
        ...this.healthState,
        authHealthy: true,
        authErrorMessage: undefined,
      };

      return this.hub.getSnapshot(sessionId)!;
    } catch (err) {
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

  async sendPrompt(
    sessionId: string,
    input: {
      text: string;
      files?: string[];
      images?: Array<{ mimeType: string; data: string; name?: string }>;
    },
  ): Promise<{ messageId: string }> {
    validateSessionId(sessionId);

    let worker = this.workers.get(sessionId);
    if (!worker || !worker.adapter.isRunning()) {
      await this.loadSession(sessionId);
      worker = this.workers.get(sessionId);
    }
    const snapshot = this.hub.getSnapshot(sessionId);
    if (!worker || !snapshot) {
      throw new NotFoundError(`Session not loaded: ${sessionId}`);
    }

    if (snapshot.status === 'awaiting_permission') {
      throw new ConflictError('当前有待审批的工具请求，请先完成审批后再发送消息');
    }
    if (snapshot.status === 'running') {
      throw new ConflictError('当前会话正在生成中，请等待完成或点击停止');
    }
    if (snapshot.status === 'error') {
      throw new ConflictError('当前会话处于异常状态，请先点击恢复会话');
    }

    const text = typeof input.text === 'string' ? input.text : '';
    const filePaths = Array.isArray(input.files) ? input.files : [];
    const rawImages = Array.isArray(input.images) ? input.images : [];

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
      const byteLength = Buffer.from(cleanBase64, 'base64').byteLength;
      if (byteLength === 0) {
        throw new ValidationError('Image data cannot be empty');
      }
      if (byteLength > MAX_IMAGE_BYTES) {
        throw new FileTooLargeError(`Image exceeds 5 MB limit (${byteLength} bytes)`);
      }
      promptImages.push({ mimeType: img.mimeType, data: cleanBase64 });
      displayImages.push({ mimeType: img.mimeType, data: cleanBase64, name: img.name });
    }

    worker.lastActivityAt = this.now();
    const messageId = `user-${crypto.randomUUID()}`;

    this.hub.publish(sessionId, {
      type: 'user_message',
      messageId,
      text,
      files: displayFiles.length > 0 ? displayFiles : undefined,
      images: displayImages.length > 0 ? displayImages : undefined,
      timestamp: new Date().toISOString(),
    });
    this.hub.publish(sessionId, { type: 'status_changed', status: 'running' });

    const activeWorker = worker;
    const turnPromise = activeWorker.adapter
      .prompt({
        sessionId,
        text,
        files: promptFiles,
        images: promptImages,
      })
      .then((res) => {
        activeWorker.lastActivityAt = this.now();
        this.hub.publish(sessionId, {
          type: 'turn_completed',
          stopReason: res.stopReason,
        });
      })
      .catch((err) => {
        if (activeWorker.closing || this.shuttingDown) {
          return;
        }
        // Only publish error if worker didn't already mark error via exit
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
    return { messageId };
  }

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
    const worker = this.workers.get(sessionId);
    if (!worker || !worker.adapter.isRunning()) {
      throw new NotFoundError(`Session worker is not active: ${sessionId}`);
    }
    worker.lastActivityAt = this.now();
    const updated = await worker.adapter.setConfigOption({ sessionId, configId, value });
    this.hub.publish(sessionId, {
      type: 'config_updated',
      configOptions: updated,
    });
    return updated;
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

  async bindSessionWorkspace(sessionId: string, workspaceId: string): Promise<void> {
    await this.workspaceRegistry.bindSessionToWorkspace(sessionId, workspaceId);
    if (this.hub.hasSession(sessionId)) {
      const ws = await this.workspaceRegistry.getWorkspace(workspaceId);
      this.hub.updateSessionMeta(sessionId, {
        workspaceId: ws.id,
        cwd: ws.path,
      });
    }
  }

  async updateAdditionalDirectories(sessionId: string, dirs: string[]): Promise<SessionSnapshot | null> {
    validateSessionId(sessionId);
    const snap = this.hub.getSnapshot(sessionId);
    if (snap && (snap.status === 'running' || snap.status === 'awaiting_permission')) {
      throw new ConflictError('会话正在运行中，请等待当前任务结束后再修改附加目录');
    }

    const resolved = await this.workspaceRegistry.setSessionAdditionalDirs(sessionId, dirs);
    this.hub.updateSessionMeta(sessionId, { additionalDirectories: resolved });

    if (this.workers.has(sessionId)) {
      await this.closeSession(sessionId);
      return this.loadSession(sessionId);
    }
    return this.hub.getSnapshot(sessionId) ?? null;
  }

  async recoverSession(sessionId: string): Promise<SessionSnapshot> {
    validateSessionId(sessionId);
    const existing = this.workers.get(sessionId);
    if (existing) {
      existing.closing = true;
      this.workers.delete(sessionId);
      await existing.adapter.dispose();
    }
    return this.loadSession(sessionId);
  }

  async closeSession(sessionId: string): Promise<void> {
    validateSessionId(sessionId);
    const worker = this.workers.get(sessionId);
    if (worker) {
      worker.closing = true;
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
    this.hub.removeSession(sessionId);
  }

  async getSessionRoots(sessionId: string): Promise<string[]> {
    validateSessionId(sessionId);
    const snap = this.hub.getSnapshot(sessionId);
    if (snap) {
      return [snap.cwd, ...snap.additionalDirectories];
    }
    const workspaceId = await this.workspaceRegistry.getWorkspaceIdForSession(sessionId);
    const extras = await this.workspaceRegistry.getSessionAdditionalDirs(sessionId);
    if (workspaceId) {
      const ws = await this.workspaceRegistry.getWorkspace(workspaceId);
      return [ws.path, ...extras];
    }
    const cached = this.sessionListCache.get(sessionId);
    if (cached) {
      return [cached.cwd, ...extras];
    }
    throw new NotFoundError(`Session not found: ${sessionId}`);
  }

  async getSessionCwd(sessionId: string): Promise<string> {
    const roots = await this.getSessionRoots(sessionId);
    return roots[0]!;
  }

  async reapIdleWorkers(): Promise<string[]> {
    const timeoutMs = await this.getIdleTimeoutMs();
    const current = this.now();
    const reaped: string[] = [];

    for (const [sessionId, worker] of this.workers.entries()) {
      const snap = this.hub.getSnapshot(sessionId);
      if (snap && snap.status === 'idle' && current - worker.lastActivityAt >= timeoutMs) {
        reaped.push(sessionId);
        await this.closeSession(sessionId);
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
    await Promise.allSettled(closePromises);

    if (this.catalogAdapter) {
      await this.catalogAdapter.dispose();
      this.catalogAdapter = null;
    }
  }
}
