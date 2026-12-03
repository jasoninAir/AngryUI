import * as crypto from 'node:crypto';
import {
  applyDomainEventToSnapshot,
  type ChatMessage,
  createEmptySnapshot,
  type DomainEvent,
  type InitSnapshotParams,
  type SequencedEvent,
  type ServerWsMessage,
  type SessionOverviewItem,
  type SessionSnapshot,
} from '@agy-acp/shared';

export const DEFAULT_SNAPSHOT_MESSAGE_WINDOW = 40;

/**
 * Trims a snapshot's `messages` array to the most recent `limit` turns so
 * mobile clients over slow tunnels do not download megabytes of old history
 * on initial load or reconnect.
 */
export function tailSnapshot(
  snapshot: SessionSnapshot,
  limit = DEFAULT_SNAPSHOT_MESSAGE_WINDOW,
): SessionSnapshot {
  const totalMessages = snapshot.messages.length;
  if (limit <= 0 || totalMessages <= limit) {
    return {
      ...snapshot,
      totalMessages,
      hasMoreMessages: false,
    };
  }
  return {
    ...snapshot,
    messages: snapshot.messages.slice(-limit),
    totalMessages,
    hasMoreMessages: true,
  };
}

export interface WsClientSink {
  send(message: ServerWsMessage): void;
}

export interface SessionHubHooks {
  onAwaitingPermission?: (info: { sessionId: string; snapshot: SessionSnapshot }) => void;
  onTurnCompleted?: (info: { sessionId: string; snapshot: SessionSnapshot }) => void;
}

export interface SessionEventHubOptions {
  ringBufferCapacity?: number;
  hooks?: SessionHubHooks;
  /**
   * Counts the steps of a session. Off by default: the console shows the
   * context water level instead, and a count nobody reads must not cost a
   * counter, a set of tool call ids or a write to the config file.
   */
  countSteps?: boolean;
}

/** O(1) push circular buffer retaining the newest `capacity` items. */
class RingBuffer<T> {
  private readonly capacity: number;
  private items: Array<T | undefined>;
  private start = 0;
  private count = 0;

  constructor(capacity: number) {
    this.capacity = Math.max(1, capacity);
    this.items = new Array<T | undefined>(this.capacity);
  }

  push(item: T): void {
    if (this.count < this.capacity) {
      const idx = (this.start + this.count) % this.capacity;
      this.items[idx] = item;
      this.count += 1;
    } else {
      this.items[this.start] = item;
      this.start = (this.start + 1) % this.capacity;
    }
  }

  oldest(): T | undefined {
    if (this.count === 0) return undefined;
    return this.items[this.start];
  }

  toArray(): T[] {
    const out: T[] = [];
    for (let i = 0; i < this.count; i += 1) {
      const idx = (this.start + i) % this.capacity;
      const item = this.items[idx];
      if (item !== undefined) {
        out.push(item);
      }
    }
    return out;
  }

  clear(): void {
    this.items = new Array<T | undefined>(this.capacity);
    this.start = 0;
    this.count = 0;
  }
}

interface HubSessionState {
  snapshot: SessionSnapshot;
  buffer: RingBuffer<SequencedEvent>;
  hydrating: boolean;
  lastHydrationFlushAt: number;
  subscribers: Set<WsClientSink>;
  hasCompletedWork: boolean;
  lastCompletedAt: string | null;
  /** Cumulative steps (user prompts + tool calls); undefined while counting is off. */
  stepCount: number | undefined;
  /** Tool call ids already counted, so a republished tool call is not counted twice. */
  countedToolCallIds: Set<string>;
}

function toOverviewItem(state: HubSessionState): SessionOverviewItem {
  const snapshot = state.snapshot;
  return {
    sessionId: snapshot.sessionId,
    workspaceId: snapshot.workspaceId,
    title: snapshot.title,
    status: snapshot.status,
    pendingPermissionCount: snapshot.pendingPermissions.length,
    updatedAt: snapshot.updatedAt,
    isLoaded: snapshot.isLoaded,
    hasCompletedWork: state.hasCompletedWork,
    lastCompletedAt: state.lastCompletedAt,
    errorMessage: snapshot.error?.message,
    isAuthError: snapshot.error?.isAuthError,
    ...(state.stepCount !== undefined ? { stepCount: state.stepCount } : {}),
  };
}

function overviewChanged(prev: SessionOverviewItem, next: SessionOverviewItem): boolean {
  return (
    prev.workspaceId !== next.workspaceId ||
    prev.title !== next.title ||
    prev.status !== next.status ||
    prev.pendingPermissionCount !== next.pendingPermissionCount ||
    prev.isLoaded !== next.isLoaded ||
    prev.hasCompletedWork !== next.hasCompletedWork ||
    prev.lastCompletedAt !== next.lastCompletedAt ||
    prev.errorMessage !== next.errorMessage ||
    prev.isAuthError !== next.isAuthError ||
    prev.stepCount !== next.stepCount
  );
}

/**
 * Maintains per-session RingBuffers, aggregated SessionSnapshots, delta replay on reconnect,
 * global overview broadcasting, and V2 notification hooks.
 */
export class SessionEventHub {
  private readonly ringBufferCapacity: number;
  private readonly hooks: SessionHubHooks;
  private readonly countSteps: boolean;
  private readonly sessions = new Map<string, HubSessionState>();
  private readonly overviewSubscribers = new Set<WsClientSink>();

  constructor(options?: SessionEventHubOptions) {
    this.ringBufferCapacity = options?.ringBufferCapacity ?? 2000;
    this.hooks = options?.hooks ?? {};
    this.countSteps = options?.countSteps ?? false;
  }

  ensureSession(init: InitSnapshotParams): SessionSnapshot {
    const existing = this.sessions.get(init.sessionId);
    if (existing) {
      const prevOverview = toOverviewItem(existing);
      existing.snapshot = {
        ...existing.snapshot,
        workspaceId: init.workspaceId !== undefined ? init.workspaceId : existing.snapshot.workspaceId,
        cwd: init.cwd || existing.snapshot.cwd,
        additionalDirectories:
          init.additionalDirectories !== undefined
            ? [...init.additionalDirectories]
            : existing.snapshot.additionalDirectories,
        title: init.title || existing.snapshot.title,
        isLoaded: true,
      };
      if (overviewChanged(prevOverview, toOverviewItem(existing))) {
        this.broadcastOverview();
      }
      return existing.snapshot;
    }

    const snapshot = createEmptySnapshot(init);
    this.sessions.set(init.sessionId, {
      snapshot,
      buffer: new RingBuffer<SequencedEvent>(this.ringBufferCapacity),
      hydrating: false,
      lastHydrationFlushAt: 0,
      subscribers: new Set<WsClientSink>(),
      hasCompletedWork: false,
      lastCompletedAt: null,
      stepCount: this.countSteps ? 0 : undefined,
      countedToolCallIds: new Set<string>(),
    });
    this.broadcastOverview();
    return snapshot;
  }

  /**
   * Restores a persisted snapshot into hub memory so a historical session can be
   * viewed immediately without first spawning a live ACP worker process.
   */
  restoreSnapshot(
    snapshot: SessionSnapshot,
    options?: { stepBaseline?: number },
  ): SessionSnapshot {
    const existing = this.sessions.get(snapshot.sessionId);
    const subscribers = existing?.subscribers ?? new Set<WsClientSink>();
    const hasAssistantOutput = snapshot.messages.some(
      (m) => m.role === 'assistant' && ((m.blocks?.length ?? 0) > 0 || Boolean(m.text)),
    );
    const restored: SessionSnapshot = {
      ...snapshot,
      epoch: crypto.randomUUID(),
      latestSeq: 0,
      status: 'idle',
      isLoaded: true,
      pendingPermission: null,
      pendingPermissions: [],
      error: null,
      queuedPrompts: [],
    };
    this.sessions.set(snapshot.sessionId, {
      snapshot: restored,
      buffer: new RingBuffer<SequencedEvent>(this.ringBufferCapacity),
      hydrating: false,
      lastHydrationFlushAt: 0,
      subscribers,
      hasCompletedWork: hasAssistantOutput,
      lastCompletedAt: hasAssistantOutput ? restored.updatedAt : null,
      stepCount: this.countSteps ? (options?.stepBaseline ?? 0) : undefined,
      countedToolCallIds: new Set<string>(),
    });
    this.broadcastOverview();
    if (subscribers.size > 0) {
      const snapMsg: ServerWsMessage = { type: 'session_snapshot', snapshot: tailSnapshot(restored) };
      const subMsg: ServerWsMessage = {
        type: 'subscribed',
        sessionId: restored.sessionId,
        lastSeq: restored.latestSeq,
        replayed: 0,
        epoch: restored.epoch,
      };
      for (const sink of subscribers) {
        try {
          sink.send(snapMsg);
          sink.send(subMsg);
        } catch {
          // Ignore closed socket send failures
        }
      }
    }
    return restored;
  }

  getSessionWorkMeta(
    sessionId: string,
  ): { hasCompletedWork: boolean; lastCompletedAt: string | null } {
    const state = this.sessions.get(sessionId);
    if (!state) {
      return { hasCompletedWork: false, lastCompletedAt: null };
    }
    return {
      hasCompletedWork: state.hasCompletedWork,
      lastCompletedAt: state.lastCompletedAt,
    };
  }

  updateSessionMeta(
    sessionId: string,
    patch: Partial<
      Pick<SessionSnapshot, 'workspaceId' | 'cwd' | 'additionalDirectories' | 'title' | 'isLoaded'>
    >,
  ): SessionSnapshot | undefined {
    const state = this.sessions.get(sessionId);
    if (!state) return undefined;
    const prevOverview = toOverviewItem(state);
    state.snapshot = {
      ...state.snapshot,
      ...patch,
      additionalDirectories:
        patch.additionalDirectories !== undefined
          ? [...patch.additionalDirectories]
          : state.snapshot.additionalDirectories,
    };
    if (overviewChanged(prevOverview, toOverviewItem(state))) {
      this.broadcastOverview();
    }
    return state.snapshot;
  }

  beginHydration(sessionId: string): void {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    state.hydrating = true;
    state.hasCompletedWork = false;
    state.lastCompletedAt = null;
    state.buffer.clear();
    // The replay recounts the steps from scratch; the persisted baseline is
    // merged back in when the hydration ends.
    state.stepCount = this.countSteps ? 0 : undefined;
    state.countedToolCallIds.clear();
    state.snapshot = {
      ...state.snapshot,
      epoch: crypto.randomUUID(),
      messages: [],
      latestSeq: 0,
      pendingPermission: null,
      pendingPermissions: [],
      error: null,
      status: 'idle',
    };
  }

  endHydration(sessionId: string, options?: { stepBaseline?: number }): void {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    state.hydrating = false;
    // A replay that covers the whole transcript is authoritative; a truncated
    // one must not shrink the count the config file already remembers.
    if (state.stepCount !== undefined) {
      state.stepCount = Math.max(state.stepCount, options?.stepBaseline ?? 0);
    }
    // Normalize any assistant message left open during historical replay
    const messages = state.snapshot.messages.map((m, idx) =>
      idx === state.snapshot.messages.length - 1 && m.role === 'assistant' && !m.stopReason
        ? { ...m, stopReason: 'end_turn' }
        : m,
    );
    const hasAssistantOutput = messages.some(
      (m) => m.role === 'assistant' && ((m.blocks?.length ?? 0) > 0 || Boolean(m.text)),
    );
    state.hasCompletedWork = hasAssistantOutput;
    state.lastCompletedAt = hasAssistantOutput ? state.snapshot.updatedAt : null;
    state.snapshot = {
      ...state.snapshot,
      status: state.snapshot.pendingPermissions.length > 0 ? 'awaiting_permission' : 'idle',
      isLoaded: true,
      messages,
    };
    this.broadcastOverview();
    if (state.subscribers.size > 0) {
      const snapMsg: ServerWsMessage = {
        type: 'session_snapshot',
        snapshot: tailSnapshot(state.snapshot),
      };
      const subMsg: ServerWsMessage = {
        type: 'subscribed',
        sessionId,
        lastSeq: state.snapshot.latestSeq,
        replayed: 0,
        epoch: state.snapshot.epoch,
      };
      for (const sink of state.subscribers) {
        try {
          sink.send(snapMsg);
          sink.send(subMsg);
        } catch {
          // Ignore closed socket send failures
        }
      }
    }
  }

  publish(sessionId: string, event: DomainEvent, timestamp?: string): SequencedEvent | undefined {
    const state = this.sessions.get(sessionId);
    if (!state) return undefined;

    const ts = timestamp ?? new Date().toISOString();
    const prevOverview = toOverviewItem(state);
    const prevStatus = state.snapshot.status;

    const seq = state.snapshot.latestSeq + 1;
    const sequenced: SequencedEvent = { seq, timestamp: ts, event };

    if (!state.hydrating) {
      state.buffer.push(sequenced);
    }

    let nextSnapshot = applyDomainEventToSnapshot(state.snapshot, event, ts);
    nextSnapshot = { ...nextSnapshot, latestSeq: seq };
    this.countStep(state, event);

    if (state.hydrating) {
      // Historical replay must never leave the session looking actively running
      if (nextSnapshot.status === 'running') {
        nextSnapshot = { ...nextSnapshot, status: 'idle' };
      }
      state.snapshot = nextSnapshot;
      if (state.subscribers.size > 0) {
        const now = Date.now();
        if (now - state.lastHydrationFlushAt >= 200) {
          state.lastHydrationFlushAt = now;
          const snapMsg: ServerWsMessage = {
            type: 'session_snapshot',
            snapshot: tailSnapshot(state.snapshot),
          };
          for (const sink of state.subscribers) {
            try {
              sink.send(snapMsg);
            } catch {
              // Ignore closed socket send failures
            }
          }
        }
      }
      return sequenced;
    }

    state.snapshot = nextSnapshot;
    if (event.type === 'turn_completed' && event.stopReason !== 'cancelled') {
      state.hasCompletedWork = true;
      state.lastCompletedAt = ts;
    }

    const msg: ServerWsMessage = {
      type: 'session_event',
      sessionId,
      seq,
      timestamp: ts,
      event,
    };
    for (const sink of state.subscribers) {
      try {
        sink.send(msg);
      } catch {
        // Ignore closed socket send failures; disconnect cleanup removes sink
      }
    }

    const nextOverview = toOverviewItem(state);
    if (overviewChanged(prevOverview, nextOverview)) {
      this.broadcastOverview();
    }

    if (prevStatus !== 'awaiting_permission' && state.snapshot.status === 'awaiting_permission') {
      try {
        this.hooks.onAwaitingPermission?.({ sessionId, snapshot: state.snapshot });
      } catch {
        // Hooks must never crash event publishing
      }
    }
    if (event.type === 'turn_completed') {
      try {
        this.hooks.onTurnCompleted?.({ sessionId, snapshot: state.snapshot });
      } catch {
        // Hooks must never crash event publishing
      }
    }

    return sequenced;
  }

  /**
   * Counts one step per user prompt and per tool call.
   *
   * A user message arrives in chunks that the reducer merges into one
   * message, so the same message id is the same step. A tool call is
   * republished as an update with the same tool call id, so the id decides
   * whether the tool call is new.
   */
  private countStep(state: HubSessionState, event: DomainEvent): void {
    if (!this.countSteps || state.stepCount === undefined) return;
    if (event.type === 'user_message') {
      const last = state.snapshot.messages[state.snapshot.messages.length - 1];
      if (last && last.role === 'user' && last.id === event.messageId) return;
      state.stepCount += 1;
      return;
    }
    if (event.type === 'tool_call') {
      if (state.countedToolCallIds.has(event.toolCallId)) return;
      state.countedToolCallIds.add(event.toolCallId);
      state.stepCount += 1;
    }
  }

  /** Cumulative steps counted for one session; undefined while counting is off. */
  getStepCount(sessionId: string): number | undefined {
    return this.sessions.get(sessionId)?.stepCount;
  }

  /** Whether the step counting is switched on at all. */
  isStepCountingEnabled(): boolean {
    return this.countSteps;
  }

  subscribeSession(
    sessionId: string,
    sink: WsClientSink,
    lastSeq?: number,
    clientEpoch?: string,
  ): void {
    const state = this.sessions.get(sessionId);
    if (!state) {
      sink.send({
        type: 'error',
        sessionId,
        code: 'SESSION_NOT_LOADED',
        message: `Session ${sessionId} is not currently loaded`,
      });
      return;
    }

    state.subscribers.add(sink);
    const latestSeq = state.snapshot.latestSeq;
    const oldestSeq = state.buffer.oldest()?.seq;
    const epochMatches = clientEpoch === undefined || clientEpoch === state.snapshot.epoch;

    const canReplayDelta =
      epochMatches &&
      lastSeq !== undefined &&
      Number.isInteger(lastSeq) &&
      lastSeq >= 0 &&
      latestSeq > 0 &&
      oldestSeq !== undefined &&
      lastSeq >= oldestSeq - 1 &&
      lastSeq <= latestSeq;

    if (canReplayDelta) {
      const delta = state.buffer.toArray().filter((item) => item.seq > lastSeq);
      for (const item of delta) {
        sink.send({
          type: 'session_event',
          sessionId,
          seq: item.seq,
          timestamp: item.timestamp,
          event: item.event,
        });
      }
      sink.send({
        type: 'subscribed',
        sessionId,
        lastSeq: latestSeq,
        replayed: delta.length,
        epoch: state.snapshot.epoch,
      });
      return;
    }

    sink.send({
      type: 'session_snapshot',
      snapshot: tailSnapshot(state.snapshot),
    });
    sink.send({
      type: 'subscribed',
      sessionId,
      lastSeq: latestSeq,
      replayed: 0,
      epoch: state.snapshot.epoch,
    });
  }

  unsubscribeSession(sessionId: string, sink: WsClientSink): void {
    const state = this.sessions.get(sessionId);
    state?.subscribers.delete(sink);
  }

  subscribeOverview(sink: WsClientSink): void {
    this.overviewSubscribers.add(sink);
    try {
      sink.send({
        type: 'overview_state',
        sessions: this.getOverview(),
      });
    } catch {
      // Ignore send error
    }
  }

  unsubscribeSink(sink: WsClientSink): void {
    this.overviewSubscribers.delete(sink);
    for (const state of this.sessions.values()) {
      state.subscribers.delete(sink);
    }
  }

  getSnapshot(sessionId: string): SessionSnapshot | undefined {
    return this.sessions.get(sessionId)?.snapshot;
  }

  getEarlierMessages(
    sessionId: string,
    beforeId?: string,
    limit = DEFAULT_SNAPSHOT_MESSAGE_WINDOW,
  ): { messages: ChatMessage[]; hasMoreMessages: boolean; totalMessages: number } {
    const state = this.sessions.get(sessionId);
    if (!state) {
      return { messages: [], hasMoreMessages: false, totalMessages: 0 };
    }
    const all = state.snapshot.messages;
    const totalMessages = all.length;
    const endIndex = beforeId ? all.findIndex((m) => m.id === beforeId) : totalMessages;
    const clampedEnd = endIndex < 0 ? 0 : endIndex;
    const safeLimit = Math.max(1, Math.min(200, limit));
    const startIndex = Math.max(0, clampedEnd - safeLimit);
    return {
      messages: all.slice(startIndex, clampedEnd),
      hasMoreMessages: startIndex > 0,
      totalMessages,
    };
  }

  hasSession(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  getOverview(): SessionOverviewItem[] {
    return Array.from(this.sessions.values(), (s) => toOverviewItem(s));
  }

  removeSession(sessionId: string): void {
    const state = this.sessions.get(sessionId);
    if (!state) return;
    state.subscribers.clear();
    this.sessions.delete(sessionId);
    this.broadcastOverview();
  }

  private broadcastOverview(): void {
    if (this.overviewSubscribers.size === 0) return;
    const msg: ServerWsMessage = {
      type: 'overview_state',
      sessions: this.getOverview(),
    };
    for (const sink of this.overviewSubscribers) {
      try {
        sink.send(msg);
      } catch {
        // Ignore closed socket send errors
      }
    }
  }
}
