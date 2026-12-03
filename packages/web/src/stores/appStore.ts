import {
  applyDomainEventToSnapshot,
  type DiffSummaryResponse,
  type HealthResponse,
  type PromptMode,
  type QuotaSnapshot,
  type ServerWsMessage,
  type SessionOverviewItem,
  type SessionSnapshot,
  type Workspace,
  type WorkspaceSessionGroup,
} from '@agy-acp/shared';
import { create } from 'zustand';
import {
  getCurrentLocale,
  setCurrentLocale,
  t,
  type Locale,
} from '../i18n/core';
import {
  diffSummaryFingerprint,
  readStoredSeenDiffs,
  writeStoredSeenDiffs,
} from '../lib/diffSeen';
import { playCompletionCue, playPermissionCue } from '../lib/soundPlayer';
import type { LocalFileTarget } from '../lib/localFileLinks';
import {
  readStoredSoundSettings,
  writeStoredSoundSettings,
  type SoundSettings,
} from '../lib/soundSettings';
import { collectSoundCues, type SoundCueDecision } from '../lib/soundTriggers';
import { api } from '../services/api';
import { wsClient, type WsConnectionStatus } from '../services/wsClient';
import {
  applyTheme,
  applyReadingWidth,
  readStoredReadingWidth,
  readStoredTheme,
  watchSystemTheme,
  writeStoredReadingWidth,
  writeStoredTheme,
  type ReadingWidth,
  type ThemeMode,
} from '../theme';

const ACTIVE_SESSION_STORAGE_KEY = 'agy_acp_active_session';
const SIDEBAR_PINNED_STORAGE_KEY = 'agy_acp_sidebar_pinned';
const INSPECTOR_PINNED_STORAGE_KEY = 'agy_acp_inspector_pinned';
const LOCALE_STORAGE_KEY = 'agy_acp_locale';

const initialLocale = getCurrentLocale();
setCurrentLocale(initialLocale);

const initialTheme = readStoredTheme();
const initialReadingWidth = readStoredReadingWidth();
applyTheme(initialTheme);

function writeStoredLocale(locale: Locale): void {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage error
  }
}

function readStoredSidebarPinned(): boolean {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_PINNED_STORAGE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

function writeStoredSidebarPinned(pinned: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_PINNED_STORAGE_KEY, pinned ? '1' : '0');
  } catch {
    // Ignore storage error
  }
}

function readStoredInspectorPinned(): boolean {
  try {
    const raw = window.localStorage.getItem(INSPECTOR_PINNED_STORAGE_KEY);
    return raw === '1';
  } catch {
    return false;
  }
}

function writeStoredInspectorPinned(pinned: boolean): void {
  try {
    window.localStorage.setItem(INSPECTOR_PINNED_STORAGE_KEY, pinned ? '1' : '0');
  } catch {
    // Ignore storage error
  }
}

function readStoredActiveSessionId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredActiveSessionId(id: string | null): void {
  try {
    if (id) {
      window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, id);
    } else {
      window.localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage error
  }
}

/** Tabs of the right-hand drawer. */
export type InspectorTab = 'changes' | 'artifacts' | 'files' | 'outline' | 'skills' | 'worker';

/** Branches of the settings modal. */
export type SettingsTab = 'general' | 'agent' | 'shortcuts';

interface AppState {
  initialized: boolean;
  wsStatus: WsConnectionStatus;
  health: HealthResponse | null;
  workspaces: Workspace[];
  homeDir: string;
  sessionGroups: WorkspaceSessionGroup[];
  overviewBySession: Record<string, SessionOverviewItem>;
  snapshots: Record<string, SessionSnapshot>;
  activeSessionId: string | null;
  loadingSessionId: string | null;
  loadingEarlierMessages: boolean;
  sidebarOpen: boolean;
  sidebarPinned: boolean;
  /** Keep the inspector drawer docked beside the chat on wide screens. */
  inspectorPinned: boolean;
  showArchived: boolean;
  /** Sidebar filter: every session, or only the ones currently running. */
  sessionFilter: 'all' | 'active';
  unreadCompletedIds: Record<string, boolean>;
  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  /** A file the chat asked for; the directory tree picks it up from here. */
  pendingTreeTarget: LocalFileTarget | null;
  settingsOpen: boolean;
  /** Which branch of the settings modal is open. */
  settingsTab: SettingsTab;
  /** One-shot request to open a config picker (model / thought level / mode). */
  configPickerRequest: { optionId: string; nonce: number } | null;
  /** One-shot request to open the quota panel. */
  quotaPanelRequest: number;
  diffSummary: DiffSummaryResponse | null;
  acknowledgedDiffBySession: Record<string, string>;
  quota: QuotaSnapshot | null;
  quotaLoading: boolean;
  globalError: string | null;
  locale: Locale;
  theme: ThemeMode;
  readingWidth: ReadingWidth;
  soundSettings: SoundSettings;

  init: () => Promise<void>;
  setSidebarOpen: (open: boolean) => void;
  setSidebarPinned: (pinned: boolean) => void;
  setInspectorPinned: (pinned: boolean) => void;
  setShowArchived: (show: boolean) => void;
  setInspectorOpen: (open: boolean, tab?: InspectorTab) => void;
  /** Opens the directory tree on the file a chat message linked to. */
  navigateToLocalFile: (target: LocalFileTarget) => void;
  clearPendingTreeTarget: () => void;
  setSettingsOpen: (open: boolean) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  requestConfigPicker: (optionId: string) => void;
  clearConfigPickerRequest: () => void;
  requestQuotaPanel: () => void;
  setLocale: (locale: Locale) => void;
  setTheme: (theme: ThemeMode) => void;
  setReadingWidth: (width: ReadingWidth) => void;
  setSoundSettings: (patch: Partial<SoundSettings>) => void;
  clearError: () => void;

  refreshHealth: () => Promise<void>;
  refreshQuota: (force?: boolean) => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
  refreshSessions: () => Promise<void>;
  refreshDiffSummary: (sessionId?: string) => Promise<void>;
  acknowledgeDiffSummary: (sessionId?: string) => void;

  addWorkspace: (path: string, name?: string) => Promise<Workspace>;
  renameWorkspace: (id: string, name: string) => Promise<Workspace>;
  removeWorkspace: (id: string) => Promise<void>;

  createNewSession: (workspaceId: string, additionalDirectories?: string[]) => Promise<void>;
  selectSession: (
    sessionId: string,
    fallbackWorkspaceId?: string,
    options?: { force?: boolean },
  ) => Promise<void>;
  loadEarlierMessages: (sessionId: string) => Promise<void>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  archiveSession: (sessionId: string, archived: boolean) => Promise<void>;
  toggleWorkspaceStar: (workspaceId: string, starred: boolean) => Promise<void>;
  setSessionSkipPermissions: (sessionId: string, enabled: boolean) => Promise<void>;
  setSessionFilter: (filter: 'all' | 'active') => void;
  setDangerouslySkipPermissions: (enabled: boolean) => Promise<void>;
  setSessionDefaults: (defaults: Record<string, string>) => Promise<void>;
  setIdleTimeoutMinutes: (minutes: number) => Promise<void>;
  setAutoCompactOverride: (value: string) => Promise<void>;
  closeActiveWorker: (sessionId: string) => Promise<void>;
  recoverErroredSession: (sessionId: string) => Promise<void>;
  bindSessionWorkspace: (sessionId: string, workspaceId: string) => Promise<void>;
  updateAdditionalDirs: (sessionId: string, dirs: string[]) => Promise<void>;

  sendPrompt: (
    text: string,
    files?: string[],
    images?: Array<{ mimeType: string; data: string; name?: string }>,
    mode?: PromptMode,
  ) => Promise<void>;
  respondPermission: (sessionId: string, requestId: string, optionId: string) => boolean;
  setConfigOption: (sessionId: string, configId: string, value: string) => void;
  cancelActiveTurn: (sessionId: string) => void;
  removeQueuedPrompt: (sessionId: string, messageId: string) => void;
  clearQueuedPrompts: (sessionId: string) => void;

  handleWsMessage: (msg: ServerWsMessage) => void;
}

const lastAutoReloadAt = new Map<string, number>();
const lastSeenCompletedAt = new Map<string, string>();
let wsFallbackPollTimer: number | null = null;
let wsFallbackPollInFlight = false;

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  wsStatus: 'disconnected',
  health: null,
  workspaces: [],
  homeDir: '',
  sessionGroups: [],
  overviewBySession: {},
  snapshots: {},
  activeSessionId: readStoredActiveSessionId(),
  loadingSessionId: null,
  loadingEarlierMessages: false,
  sidebarOpen: false,
  sidebarPinned: readStoredSidebarPinned(),
  inspectorPinned: readStoredInspectorPinned(),
  showArchived: false,
  sessionFilter: 'all',
  unreadCompletedIds: {},
  inspectorOpen: false,
  inspectorTab: 'changes',
  pendingTreeTarget: null,
  settingsOpen: false,
  settingsTab: 'general',
  configPickerRequest: null,
  quotaPanelRequest: 0,
  diffSummary: null,
  acknowledgedDiffBySession: readStoredSeenDiffs(),
  quota: null,
  quotaLoading: false,
  globalError: null,
  locale: initialLocale,
  theme: initialTheme,
  readingWidth: initialReadingWidth,
  soundSettings: readStoredSoundSettings(),

  async init() {
    if (get().initialized) return;
    set({ initialized: true });
    applyReadingWidth(get().readingWidth);

    wsClient.start({
      onStatusChange: (wsStatus) => {
        set({ wsStatus });
        if (wsStatus === 'reconnecting' || wsStatus === 'disconnected') {
          if (wsFallbackPollTimer === null && typeof window !== 'undefined') {
            wsFallbackPollTimer = window.setInterval(() => {
              if (wsFallbackPollInFlight) return;
              if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
              const { activeSessionId, wsStatus: currentStatus } = get();
              if (currentStatus === 'connected' || currentStatus === 'unauthorized') return;
              wsFallbackPollInFlight = true;
              const tasks: Array<Promise<unknown>> = [get().refreshSessions()];
              if (activeSessionId) {
                tasks.push(
                  api.loadSession(activeSessionId).then((res) => {
                    get().handleWsMessage({ type: 'session_snapshot', snapshot: res.snapshot });
                  }),
                );
              }
              void Promise.allSettled(tasks).finally(() => {
                wsFallbackPollInFlight = false;
              });
            }, 4000);
          }
        } else if (wsFallbackPollTimer !== null && typeof window !== 'undefined') {
          window.clearInterval(wsFallbackPollTimer);
          wsFallbackPollTimer = null;
        }
      },
      onMessage: (msg) => get().handleWsMessage(msg),
      getLastCursor: (sessionId) => {
        const snap = get().snapshots[sessionId];
        return snap ? { lastSeq: snap.latestSeq, epoch: snap.epoch } : undefined;
      },
    });

    await Promise.allSettled([
      get().refreshHealth(),
      get().refreshWorkspaces(),
      get().refreshSessions(),
    ]);

    const storedId = get().activeSessionId;
    if (storedId) {
      await get()
        .selectSession(storedId)
        .catch(() => {
          writeStoredActiveSessionId(null);
          set({ activeSessionId: null });
        });
    } else if (get().workspaces.length === 0) {
      // First-time visit: open sidebar drawer so user can immediately add workspace or pick history
      set({ sidebarOpen: true });
    }
  },

  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setSidebarPinned: (sidebarPinned) => {
    writeStoredSidebarPinned(sidebarPinned);
    set({ sidebarPinned });
  },
  setInspectorPinned: (inspectorPinned) => {
    writeStoredInspectorPinned(inspectorPinned);
    set({ inspectorPinned });
  },
  setShowArchived: (showArchived) => set({ showArchived }),
  setSessionFilter: (sessionFilter) => set({ sessionFilter }),
  setInspectorOpen: (inspectorOpen, tab) =>
    set((state) => ({
      inspectorOpen,
      inspectorTab: tab ?? state.inspectorTab,
    })),
  navigateToLocalFile: (target) =>
    set({
      pendingTreeTarget: target,
      inspectorOpen: true,
      inspectorTab: 'files',
    }),
  clearPendingTreeTarget: () => set({ pendingTreeTarget: null }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  requestConfigPicker: (optionId) =>
    set((state) => ({
      configPickerRequest: {
        optionId,
        nonce: (state.configPickerRequest?.nonce ?? 0) + 1,
      },
    })),
  clearConfigPickerRequest: () => set({ configPickerRequest: null }),
  requestQuotaPanel: () => set((state) => ({ quotaPanelRequest: state.quotaPanelRequest + 1 })),
  setLocale: (locale) => {
    setCurrentLocale(locale);
    writeStoredLocale(locale);
    set({ locale });
  },
  setTheme: (theme) => {
    writeStoredTheme(theme);
    applyTheme(theme);
    set({ theme });
  },
  setReadingWidth: (readingWidth) => {
    writeStoredReadingWidth(readingWidth);
    applyReadingWidth(readingWidth);
    set({ readingWidth });
  },
  setSoundSettings: (patch) => {
    const next = { ...get().soundSettings, ...patch };
    writeStoredSoundSettings(next);
    set({ soundSettings: next });
  },
  clearError: () => set({ globalError: null }),

  async refreshHealth() {
    try {
      const health = await api.fetchHealth();
      set({ health });
    } catch (err) {
      set({ globalError: err instanceof Error ? err.message : t('store.healthUnreachable') });
    }
  },

  async refreshQuota(force = false) {
    set({ quotaLoading: true });
    try {
      const quota = await api.fetchQuota(force);
      set({ quota });
    } catch (err) {
      set({
        quota: {
          available: false,
          reason: 'network_error',
          message: err instanceof Error ? err.message : t('store.quotaFailed'),
          groups: [],
          updatedAt: null,
        },
      });
    } finally {
      set({ quotaLoading: false });
    }
  },

  async refreshWorkspaces() {
    try {
      const res = await api.fetchWorkspaces();
      set({ workspaces: res.workspaces, homeDir: res.homeDir });
    } catch (err) {
      set({ globalError: err instanceof Error ? err.message : t('store.workspacesFailed') });
    }
  },

  async refreshSessions() {
    try {
      const res = await api.fetchSessions();
      const autoWorkspaces = res.groups
        .map((g) => g.workspace)
        .filter((w): w is Workspace => w !== null);
      set((state) => ({
        sessionGroups: res.groups,
        ...(autoWorkspaces.length > 0 || state.workspaces.length > 0
          ? { workspaces: autoWorkspaces }
          : {}),
      }));
    } catch (err) {
      set({ globalError: err instanceof Error ? err.message : t('store.sessionsFailed') });
    }
  },

  async refreshDiffSummary(sessionId?: string) {
    const sid = sessionId ?? get().activeSessionId;
    if (!sid) {
      set({ diffSummary: null });
      return;
    }
    try {
      const diffSummary = await api.fetchSessionDiff(sid);
      if (get().activeSessionId === sid) {
        set({ diffSummary });
      }
    } catch {
      // Non-fatal if session isn't loaded yet
    }
  },

  acknowledgeDiffSummary(sessionId?: string) {
    const sid = sessionId ?? get().activeSessionId;
    const fp = diffSummaryFingerprint(get().diffSummary);
    if (!sid || !fp || get().acknowledgedDiffBySession[sid] === fp) {
      return;
    }
    set((state) => {
      if (state.acknowledgedDiffBySession[sid] === fp) {
        return state;
      }
      const next = { ...state.acknowledgedDiffBySession, [sid]: fp };
      writeStoredSeenDiffs(next);
      return { acknowledgedDiffBySession: next };
    });
  },

  async addWorkspace(path: string, name?: string) {
    const res = await api.addWorkspace(path, name);
    await Promise.all([get().refreshWorkspaces(), get().refreshSessions()]);
    return res.workspace;
  },

  async renameWorkspace(id: string, name: string) {
    const res = await api.renameWorkspace(id, name);
    await Promise.all([get().refreshWorkspaces(), get().refreshSessions()]);
    return res.workspace;
  },

  async removeWorkspace(id: string) {
    const res = await api.removeWorkspace(id);
    const archivedIds = new Set(res.archivedSessionIds ?? []);
    set((state) => {
      const nextSnapshots = { ...state.snapshots };
      const nextUnread = { ...state.unreadCompletedIds };
      const nextAck = { ...state.acknowledgedDiffBySession };
      let ackChanged = false;
      let nextActive = state.activeSessionId;
      for (const sid of archivedIds) {
        delete nextSnapshots[sid];
        delete nextUnread[sid];
        if (sid in nextAck) {
          delete nextAck[sid];
          ackChanged = true;
        }
      }
      if (ackChanged) {
        writeStoredSeenDiffs(nextAck);
      }
      if (nextActive && archivedIds.has(nextActive)) {
        nextActive = null;
        writeStoredActiveSessionId(null);
        wsClient.clearActiveSession();
      }
      return {
        snapshots: nextSnapshots,
        unreadCompletedIds: nextUnread,
        acknowledgedDiffBySession: ackChanged ? nextAck : state.acknowledgedDiffBySession,
        activeSessionId: nextActive,
        diffSummary: nextActive ? state.diffSummary : null,
      };
    });
    await Promise.all([get().refreshWorkspaces(), get().refreshSessions()]);
  },

  async renameSession(sessionId: string, title: string) {
    const res = await api.renameSession(sessionId, title);
    set((state) => {
      const existingSnap = state.snapshots[sessionId];
      return {
        snapshots: existingSnap
          ? { ...state.snapshots, [sessionId]: { ...existingSnap, title: res.title } }
          : state.snapshots,
        sessionGroups: state.sessionGroups.map((group) => ({
          ...group,
          sessions: group.sessions.map((s) =>
            s.sessionId === sessionId ? { ...s, title: res.title } : s,
          ),
        })),
      };
    });
    await get().refreshSessions();
  },

  async toggleWorkspaceStar(workspaceId: string, starred: boolean) {
    await api.setWorkspaceStar(workspaceId, starred);
    await get().refreshSessions();
  },

  async setSessionSkipPermissions(sessionId: string, enabled: boolean) {
    await api.setSessionSkipPermissions(sessionId, enabled);
    await Promise.all([get().refreshSessions(), get().selectSession(sessionId).catch(() => {})]);
  },

  async setDangerouslySkipPermissions(enabled: boolean) {
    await api.updateSettings({ dangerouslySkipPermissions: enabled });
  },

  async setSessionDefaults(defaults: Record<string, string>) {
    await api.updateSettings({ sessionDefaults: defaults });
    await get().refreshHealth();
  },

  async setIdleTimeoutMinutes(minutes: number) {
    await api.updateSettings({ idleTimeoutMinutes: minutes });
    await get().refreshHealth();
  },

  async setAutoCompactOverride(value: string) {
    await api.updateSettings({ autoCompactOverride: value });
    await get().refreshHealth();
  },

  async archiveSession(sessionId: string, archived: boolean) {
    await api.archiveSession(sessionId, archived);
    set((state) => {
      const nextUnread = { ...state.unreadCompletedIds };
      const nextSnapshots = { ...state.snapshots };
      const nextAck = { ...state.acknowledgedDiffBySession };
      let ackChanged = false;
      let nextActive = state.activeSessionId;
      if (archived) {
        delete nextUnread[sessionId];
        delete nextSnapshots[sessionId];
        if (sessionId in nextAck) {
          delete nextAck[sessionId];
          ackChanged = true;
          writeStoredSeenDiffs(nextAck);
        }
        if (nextActive === sessionId) {
          nextActive = null;
          writeStoredActiveSessionId(null);
          wsClient.clearActiveSession();
        }
      }
      return {
        snapshots: nextSnapshots,
        unreadCompletedIds: nextUnread,
        acknowledgedDiffBySession: ackChanged ? nextAck : state.acknowledgedDiffBySession,
        activeSessionId: nextActive,
        diffSummary: nextActive ? state.diffSummary : null,
      };
    });
    await get().refreshSessions();
  },

  async createNewSession(workspaceId: string, additionalDirectories?: string[]) {
    set({ loadingSessionId: '__new__', globalError: null });
    try {
      const { snapshot } = await api.createSession(workspaceId, additionalDirectories);
      writeStoredActiveSessionId(snapshot.sessionId);
      set((state) => ({
        snapshots: { ...state.snapshots, [snapshot.sessionId]: snapshot },
        activeSessionId: snapshot.sessionId,
        diffSummary: null,
        loadingSessionId: null,
  loadingEarlierMessages: false,
        sidebarOpen: false,
      }));
      wsClient.subscribeSession(snapshot.sessionId, snapshot.latestSeq, snapshot.epoch);
      await Promise.allSettled([get().refreshSessions(), get().refreshDiffSummary(snapshot.sessionId)]);
    } catch (err) {
      set({
        loadingSessionId: null,
  loadingEarlierMessages: false,
        globalError: err instanceof Error ? err.message : t('store.createSessionFailed'),
      });
      throw err;
    }
  },

  async selectSession(sessionId: string, fallbackWorkspaceId?: string, options?: { force?: boolean }) {
    const existing = get().snapshots[sessionId];
    const needsLoad = Boolean(options?.force || !existing || !existing.isLoaded);
    set({
      loadingSessionId: sessionId,
      globalError: null,
      activeSessionId: sessionId,
      sidebarOpen: false,
      diffSummary: get().activeSessionId === sessionId ? get().diffSummary : null,
    });
    if (needsLoad) {
      wsClient.subscribeSession(sessionId, existing?.latestSeq ?? 0, existing?.epoch);
    }
    try {
      let snapshot = existing;
      if (options?.force || !snapshot || !snapshot.isLoaded) {
        const res = await api.loadSession(sessionId, fallbackWorkspaceId);
        snapshot = res.snapshot;
      }
      writeStoredActiveSessionId(sessionId);
      const completedAt =
        get().overviewBySession[sessionId]?.lastCompletedAt ?? snapshot.updatedAt;
      if (completedAt) {
        lastSeenCompletedAt.set(sessionId, completedAt);
      }
      set((state) => {
        const nextUnread = { ...state.unreadCompletedIds };
        delete nextUnread[sessionId];
        return {
          snapshots: { ...state.snapshots, [sessionId]: snapshot! },
          activeSessionId: sessionId,
          diffSummary: state.activeSessionId === sessionId ? state.diffSummary : null,
          loadingSessionId: null,
  loadingEarlierMessages: false,
          sidebarOpen: false,
          unreadCompletedIds: nextUnread,
        };
      });
      wsClient.subscribeSession(sessionId, snapshot.latestSeq, snapshot.epoch);
      await Promise.allSettled([get().refreshSessions(), get().refreshDiffSummary(sessionId)]);
    } catch (err) {
      set({
        loadingSessionId: null,
  loadingEarlierMessages: false,
        globalError: err instanceof Error ? err.message : t('store.loadSessionFailed'),
      });
      throw err;
    }
  },

  async loadEarlierMessages(sessionId: string) {
    if (get().loadingEarlierMessages) return;
    const snap = get().snapshots[sessionId];
    if (!snap || !snap.hasMoreMessages || snap.messages.length === 0) return;
    set({ loadingEarlierMessages: true });
    try {
      const oldestId = snap.messages[0]?.id;
      const page = await api.getSessionMessages(sessionId, oldestId, 40);
      set((state) => {
        const current = state.snapshots[sessionId];
        if (!current) return { loadingEarlierMessages: false };
        const existingIds = new Set(current.messages.map((m) => m.id));
        const prepended = page.messages.filter((m) => !existingIds.has(m.id));
        return {
          loadingEarlierMessages: false,
          snapshots: {
            ...state.snapshots,
            [sessionId]: {
              ...current,
              messages: [...prepended, ...current.messages],
              hasMoreMessages: page.hasMoreMessages,
              totalMessages: page.totalMessages,
            },
          },
        };
      });
    } catch {
      set({ loadingEarlierMessages: false });
    }
  },

  async closeActiveWorker(sessionId: string) {
    await api.closeSession(sessionId);
    set((state) => {
      const nextSnapshots = { ...state.snapshots };
      delete nextSnapshots[sessionId];
      const isCurrent = state.activeSessionId === sessionId;
      if (isCurrent) {
        writeStoredActiveSessionId(null);
        wsClient.clearActiveSession();
      }
      return {
        snapshots: nextSnapshots,
        activeSessionId: isCurrent ? null : state.activeSessionId,
        diffSummary: isCurrent ? null : state.diffSummary,
      };
    });
    await get().refreshSessions();
  },

  async recoverErroredSession(sessionId: string) {
    set({ loadingSessionId: sessionId, globalError: null });
    try {
      const { snapshot } = await api.recoverSession(sessionId);
      set((state) => ({
        snapshots: { ...state.snapshots, [sessionId]: snapshot },
        loadingSessionId: null,
  loadingEarlierMessages: false,
      }));
      wsClient.subscribeSession(sessionId, snapshot.latestSeq, snapshot.epoch);
      await get().refreshSessions();
    } catch (err) {
      set({
        loadingSessionId: null,
  loadingEarlierMessages: false,
        globalError: err instanceof Error ? err.message : t('store.recoverFailed'),
      });
    }
  },

  async bindSessionWorkspace(sessionId: string, workspaceId: string) {
    await api.bindSessionWorkspace(sessionId, workspaceId);
    set((state) => {
      const existing = state.snapshots[sessionId];
      if (!existing) return state;
      return {
        snapshots: {
          ...state.snapshots,
          [sessionId]: { ...existing, workspaceId },
        },
      };
    });
    await get().refreshSessions();
  },

  async updateAdditionalDirs(sessionId: string, dirs: string[]) {
    const res = await api.updateSessionDirectories(sessionId, dirs);
    if (res.snapshot) {
      set((state) => ({
        snapshots: { ...state.snapshots, [sessionId]: res.snapshot! },
      }));
      wsClient.subscribeSession(sessionId, res.snapshot.latestSeq, res.snapshot.epoch);
    }
    await get().refreshSessions();
  },

  async sendPrompt(text, files, images, mode) {
    const sid = get().activeSessionId;
    if (!sid) {
      set({ globalError: t('store.selectSessionFirst') });
      return;
    }
    const ok = wsClient.send({
      type: 'prompt',
      sessionId: sid,
      text,
      files,
      images,
      ...(mode ? { mode } : {}),
    });
    if (!ok) {
      set({ globalError: t('store.wsReconnecting') });
    }
  },

  respondPermission(sessionId, requestId, optionId) {
    const ok = wsClient.send({
      type: 'permission_response',
      sessionId,
      requestId,
      optionId,
    });
    if (!ok) {
      set({ globalError: t('store.wsNotConnectedApproval') });
    }
    return ok;
  },

  setConfigOption(sessionId, configId, value) {
    const ok = wsClient.send({
      type: 'set_config',
      sessionId,
      configId,
      value,
    });
    if (!ok) {
      set({ globalError: t('store.wsNotConnectedConfig') });
    }
  },

  cancelActiveTurn(sessionId) {
    wsClient.send({ type: 'cancel', sessionId });
  },

  removeQueuedPrompt(sessionId, messageId) {
    const ok = wsClient.send({ type: 'queue_remove', sessionId, messageId });
    if (!ok) {
      set({ globalError: t('store.wsReconnecting') });
    }
  },

  clearQueuedPrompts(sessionId) {
    const ok = wsClient.send({ type: 'queue_clear', sessionId });
    if (!ok) {
      set({ globalError: t('store.wsReconnecting') });
    }
  },

  handleWsMessage(msg) {
    switch (msg.type) {
      case 'overview_state': {
        // Sound decisions are computed outside the state updater: React
        // StrictMode may invoke it twice, and a cue must never ring twice.
        const prevOverview = get().overviewBySession;
        const activeSessionId = get().activeSessionId;
        const pageVisible =
          typeof document === 'undefined' ? true : document.visibilityState === 'visible';
        const decisions = collectSoundCues(prevOverview, msg.sessions, {
          activeSessionId,
          pageVisible,
        });

        const nextMap: Record<string, SessionOverviewItem> = {};
        for (const item of msg.sessions) {
          nextMap[item.sessionId] = item;
        }
        set((state) => {
          const nextUnread = { ...state.unreadCompletedIds };
          for (const item of msg.sessions) {
            const prevItem = state.overviewBySession[item.sessionId];
            if (!item.lastCompletedAt) continue;
            const prevSeen = lastSeenCompletedAt.get(item.sessionId);
            if (item.sessionId === state.activeSessionId) {
              lastSeenCompletedAt.set(item.sessionId, item.lastCompletedAt);
              delete nextUnread[item.sessionId];
            } else if (
              prevItem &&
              (prevItem.status === 'running' || prevItem.status === 'awaiting_permission') &&
              item.status === 'idle' &&
              item.hasCompletedWork &&
              item.lastCompletedAt !== prevSeen
            ) {
              nextUnread[item.sessionId] = true;
            }
          }

          const nextSnapshots: Record<string, SessionSnapshot> = {};
          for (const [sid, snap] of Object.entries(state.snapshots)) {
            const live = nextMap[sid];
            nextSnapshots[sid] = live
              ? { ...snap, isLoaded: live.isLoaded }
              : { ...snap, isLoaded: false };
          }
          return {
            overviewBySession: nextMap,
            unreadCompletedIds: nextUnread,
            snapshots: nextSnapshots,
            sessionGroups: state.sessionGroups.map((group) => ({
              ...group,
              sessions: group.sessions.map((s) => {
                const live = nextMap[s.sessionId];
                if (!live) {
                  return { ...s, isLoaded: false, status: 'idle', pendingPermissionCount: 0 };
                }
                return {
                  ...s,
                  title: live.title,
                  status: live.status,
                  isLoaded: live.isLoaded,
                  pendingPermissionCount: live.pendingPermissionCount,
                  updatedAt: live.updatedAt ?? s.updatedAt,
                  hasCompletedWork: live.hasCompletedWork ?? s.hasCompletedWork,
                  lastCompletedAt: live.lastCompletedAt ?? s.lastCompletedAt,
                  stepCount: live.stepCount ?? s.stepCount,
                };
              }),
            })),
          };
        });

        playSoundCues(decisions, get().soundSettings);
        break;
      }

      case 'session_snapshot': {
        const snap = msg.snapshot;
        set((state) => {
          const existing = state.snapshots[snap.sessionId];
          if (
            existing &&
            snap.hasMoreMessages &&
            existing.messages.length > snap.messages.length &&
            snap.messages.length > 0
          ) {
            const firstTailId = snap.messages[0]?.id;
            const anchorIdx = firstTailId ? existing.messages.findIndex((m) => m.id === firstTailId) : -1;
            if (anchorIdx > 0) {
              const prefix = existing.messages.slice(0, anchorIdx);
              const total = snap.totalMessages ?? prefix.length + snap.messages.length;
              return {
                snapshots: {
                  ...state.snapshots,
                  [snap.sessionId]: {
                    ...snap,
                    messages: [...prefix, ...snap.messages],
                    totalMessages: total,
                    hasMoreMessages: prefix.length + snap.messages.length < total,
                  },
                },
              };
            }
          }
          return {
            snapshots: { ...state.snapshots, [snap.sessionId]: snap },
          };
        });
        break;
      }

      case 'session_event': {
        const state = get();
        const existing = state.snapshots[msg.sessionId];
        if (!existing) return;
        if (msg.seq <= existing.latestSeq) return;

        const updated = {
          ...applyDomainEventToSnapshot(existing, msg.event, msg.timestamp),
          latestSeq: msg.seq,
        };
        set((prev) => ({
          snapshots: { ...prev.snapshots, [msg.sessionId]: updated },
        }));

        if (msg.event.type === 'turn_completed' && msg.sessionId === state.activeSessionId) {
          void get().refreshDiffSummary(msg.sessionId);
        }
        if (msg.event.type === 'session_error' && msg.event.isAuthError) {
          void get().refreshHealth();
        }
        break;
      }

      case 'subscribed': {
        break;
      }

      case 'error': {
        if (msg.code === 'SESSION_NOT_LOADED' && msg.sessionId && msg.sessionId === get().activeSessionId) {
          const now = Date.now();
          const lastAt = lastAutoReloadAt.get(msg.sessionId) ?? 0;
          if (get().loadingSessionId !== msg.sessionId && now - lastAt > 3000) {
            lastAutoReloadAt.set(msg.sessionId, now);
            void get()
              .selectSession(msg.sessionId, undefined, { force: true })
              .catch(() => {});
          }
          return;
        }
        set({ globalError: msg.message });
        break;
      }
    }
  },
}));

function playSoundCues(decisions: SoundCueDecision[], settings: SoundSettings): void {
  if (!settings.enabled) return;
  for (const decision of decisions) {
    if (decision.cue === 'permission') {
      if (!settings.permission) continue;
      playPermissionCue(settings.volume);
    } else {
      if (!settings.completion) continue;
      playCompletionCue(settings.volume);
    }
  }
}

// Follow the OS colour scheme while the user picked "system".
watchSystemTheme(() => {
  if (useAppStore.getState().theme === 'system') applyTheme('system');
});
