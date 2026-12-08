import type { DomainEvent } from './types/events.js';
import type { ChatMessage, MessageBlock, SessionSnapshot } from './types/snapshot.js';

export interface InitSnapshotParams {
  sessionId: string;
  workspaceId: string | null;
  cwd: string;
  additionalDirectories?: string[];
  title?: string;
  updatedAt?: string | null;
  epoch?: string;
}

function generateEpoch(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `ep-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createEmptySnapshot(init: InitSnapshotParams): SessionSnapshot {
  return {
    sessionId: init.sessionId,
    workspaceId: init.workspaceId,
    cwd: init.cwd,
    additionalDirectories: init.additionalDirectories ? [...init.additionalDirectories] : [],
    title: init.title || '',
    status: 'idle',
    isLoaded: true,
    epoch: init.epoch ?? generateEpoch(),
    latestSeq: 0,
    messages: [],
    queuedPrompts: [],
    configOptions: [],
    availableCommands: [],
    usage: null,
    pendingPermission: null,
    pendingPermissions: [],
    error: null,
    updatedAt: init.updatedAt ?? new Date().toISOString(),
  };
}

function getOrCreateActiveAssistantMessage(
  messages: ChatMessage[],
  timestamp: string,
): ChatMessage[] {
  const last = messages[messages.length - 1];
  if (last && last.role === 'assistant' && !last.stopReason) {
    return messages;
  }
  const newMsg: ChatMessage = {
    id: `assistant-${messages.length + 1}`,
    role: 'assistant',
    timestamp,
    blocks: [],
  };
  return [...messages, newMsg];
}

function updateLastAssistantMessage(
  messages: ChatMessage[],
  timestamp: string,
  updater: (blocks: MessageBlock[]) => MessageBlock[],
): ChatMessage[] {
  const ensured = getOrCreateActiveAssistantMessage(messages, timestamp);
  const idx = ensured.length - 1;
  const last = ensured[idx]!;
  const updatedBlocks = updater(last.blocks ?? []);
  const next = ensured.slice();
  next[idx] = {
    ...last,
    blocks: updatedBlocks,
  };
  return next;
}

function deriveTitleFromUserText(text: string): string | null {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  if (!trimmed) return null;
  return trimmed.length > 40 ? `${trimmed.slice(0, 40)}...` : trimmed;
}

export function applyDomainEventToSnapshot(
  snapshot: SessionSnapshot,
  event: DomainEvent,
  timestamp: string = new Date().toISOString(),
): SessionSnapshot {
  switch (event.type) {
    case 'user_message': {
      const prevLast = snapshot.messages[snapshot.messages.length - 1];
      if (prevLast && prevLast.role === 'user' && prevLast.id === event.messageId) {
        const mergedMessages = snapshot.messages.slice();
        mergedMessages[mergedMessages.length - 1] = {
          ...prevLast,
          text: `${prevLast.text ?? ''}${event.text}`,
          files: event.files ?? prevLast.files,
          images: event.images ?? prevLast.images,
        };
        return {
          ...snapshot,
          messages: mergedMessages,
          updatedAt: event.timestamp || timestamp,
        };
      }
      const userMsg: ChatMessage = {
        id: event.messageId,
        role: 'user',
        timestamp: event.timestamp || timestamp,
        text: event.text,
        files: event.files,
        images: event.images,
      };
      // Mark any prior assistant message as finalized
      const prevMessages = snapshot.messages.map((m, i) =>
        i === snapshot.messages.length - 1 && m.role === 'assistant' && !m.stopReason
          ? { ...m, stopReason: 'end_turn' }
          : m,
      );
      const maybeTitle =
        snapshot.messages.length === 0 && !snapshot.title
          ? deriveTitleFromUserText(event.text)
          : null;
      return {
        ...snapshot,
        title: maybeTitle ?? snapshot.title,
        messages: [...prevMessages, userMsg],
        error: null,
        updatedAt: event.timestamp || timestamp,
      };
    }

    case 'thought_delta': {
      if (!event.delta) return snapshot;
      const messages = updateLastAssistantMessage(snapshot.messages, timestamp, (blocks) => {
        const last = blocks[blocks.length - 1];
        if (last && last.type === 'thought') {
          const next = blocks.slice();
          next[blocks.length - 1] = { ...last, text: last.text + event.delta };
          return next;
        }
        return [
          ...blocks,
          { id: `thought-${blocks.length + 1}`, type: 'thought', text: event.delta },
        ];
      });
      return { ...snapshot, messages, updatedAt: timestamp };
    }

    case 'text_delta': {
      if (!event.delta) return snapshot;
      const messages = updateLastAssistantMessage(snapshot.messages, timestamp, (blocks) => {
        const last = blocks[blocks.length - 1];
        if (last && last.type === 'text') {
          const next = blocks.slice();
          next[blocks.length - 1] = { ...last, text: last.text + event.delta };
          return next;
        }
        return [
          ...blocks,
          { id: `text-${blocks.length + 1}`, type: 'text', text: event.delta },
        ];
      });
      return { ...snapshot, messages, updatedAt: timestamp };
    }

    case 'image_delta': {
      const messages = updateLastAssistantMessage(snapshot.messages, timestamp, (blocks) => [
        ...blocks,
        {
          id: `image-${blocks.length + 1}`,
          type: 'image',
          mimeType: event.mimeType,
          data: event.data,
          uri: event.uri,
          alt: event.alt,
        },
      ]);
      return { ...snapshot, messages, updatedAt: timestamp };
    }

    case 'tool_call': {
      // Search across recent assistant messages (primarily the active one) for matching toolCallId
      const ensured = getOrCreateActiveAssistantMessage(snapshot.messages, timestamp);
      const nextMessages = ensured.slice();
      let updatedExisting = false;

      for (let mIdx = nextMessages.length - 1; mIdx >= 0; mIdx -= 1) {
        const msg = nextMessages[mIdx]!;
        if (msg.role !== 'assistant' || !msg.blocks) continue;
        const bIdx = msg.blocks.findIndex(
          (b) => b.type === 'tool_call' && b.toolCallId === event.toolCallId,
        );
        if (bIdx !== -1) {
          const existing = msg.blocks[bIdx] as Extract<MessageBlock, { type: 'tool_call' }>;
          const nextBlocks = msg.blocks.slice();
          nextBlocks[bIdx] = {
            ...existing,
            title: event.title ?? existing.title,
            kind: event.kind ?? existing.kind,
            status: event.status ?? existing.status,
            rawInput: event.rawInput !== undefined ? event.rawInput : existing.rawInput,
            rawOutput: event.rawOutput !== undefined ? event.rawOutput : existing.rawOutput,
            content: event.content !== undefined ? event.content : existing.content,
            locations: event.locations !== undefined ? event.locations : existing.locations,
          };
          nextMessages[mIdx] = { ...msg, blocks: nextBlocks };
          updatedExisting = true;
          break;
        }
      }

      if (!updatedExisting) {
        const lastIdx = nextMessages.length - 1;
        const lastMsg = nextMessages[lastIdx]!;
        const blocks = lastMsg.blocks ?? [];
        const newBlock: MessageBlock = {
          id: `tool-${event.toolCallId}`,
          type: 'tool_call',
          toolCallId: event.toolCallId,
          title: event.title ?? '',
          kind: event.kind,
          status: event.status ?? 'pending',
          rawInput: event.rawInput,
          rawOutput: event.rawOutput,
          content: event.content,
          locations: event.locations,
        };
        nextMessages[lastIdx] = { ...lastMsg, blocks: [...blocks, newBlock] };
      }

      return { ...snapshot, messages: nextMessages, updatedAt: timestamp };
    }

    case 'permission_request': {
      const existingQueue = snapshot.pendingPermissions ?? [];
      const deduped = existingQueue.some((p) => p.requestId === event.permission.requestId)
        ? existingQueue
        : [...existingQueue, event.permission];
      return {
        ...snapshot,
        status: 'awaiting_permission',
        pendingPermissions: deduped,
        pendingPermission: deduped[0] ?? null,
        updatedAt: timestamp,
      };
    }

    case 'permission_resolved': {
      const existingQueue = snapshot.pendingPermissions ?? [];
      const nextQueue = existingQueue.filter((p) => p.requestId !== event.requestId);
      const nextHead = nextQueue[0] ?? null;
      return {
        ...snapshot,
        pendingPermissions: nextQueue,
        pendingPermission: nextHead,
        status: nextHead ? 'awaiting_permission' : 'running',
        updatedAt: timestamp,
      };
    }

    case 'commands_updated': {
      return {
        ...snapshot,
        availableCommands: event.commands,
      };
    }

    case 'config_updated': {
      return {
        ...snapshot,
        configOptions: event.configOptions,
      };
    }

    case 'usage_updated': {
      return {
        ...snapshot,
        usage: event.usage,
      };
    }

    case 'status_changed': {
      return {
        ...snapshot,
        status: event.status,
        error: event.status === 'running' || event.status === 'idle' ? null : snapshot.error,
        updatedAt: timestamp,
      };
    }

    case 'model_used': {
      const ensured = getOrCreateActiveAssistantMessage(snapshot.messages, timestamp);
      const idx = ensured.length - 1;
      const next = ensured.slice();
      next[idx] = { ...ensured[idx]!, modelId: event.modelId };
      return { ...snapshot, messages: next, updatedAt: timestamp };
    }

    case 'turn_completed': {
      const messages = snapshot.messages.slice();
      const last = messages[messages.length - 1];
      if (last && last.role === 'assistant') {
        messages[messages.length - 1] = {
          ...last,
          stopReason: event.stopReason ?? 'end_turn',
        };
      }
      return {
        ...snapshot,
        // A queued prompt is dispatched right after this turn, so the session
        // stays "running" instead of flashing "idle" in between.
        status: snapshot.queuedPrompts.length > 0 ? 'running' : 'idle',
        pendingPermission: null,
        pendingPermissions: [],
        messages,
        updatedAt: timestamp,
      };
    }

    case 'queue_updated': {
      return {
        ...snapshot,
        queuedPrompts: event.prompts,
        updatedAt: timestamp,
      };
    }

    case 'session_error': {
      return {
        ...snapshot,
        status: 'error',
        pendingPermission: null,
        pendingPermissions: [],
        error: {
          message: event.message,
          isAuthError: event.isAuthError,
          recoverable: event.recoverable,
          timestamp,
        },
        updatedAt: timestamp,
      };
    }

    case 'unknown_event': {
      const messages = updateLastAssistantMessage(snapshot.messages, timestamp, (blocks) => [
        ...blocks,
        {
          id: `unknown-${blocks.length + 1}`,
          type: 'unknown_event',
          rawType: event.rawType,
          payload: event.payload,
        },
      ]);
      return { ...snapshot, messages, updatedAt: timestamp };
    }

    case 'compaction_update': {
      // The first update for an id places the compaction in the transcript;
      // later ones patch the same block in place.
      const messages = updateLastAssistantMessage(snapshot.messages, timestamp, (blocks) => {
        const idx = blocks.findIndex(
          (b) => b.type === 'compaction' && b.compactionId === event.compactionId,
        );
        if (idx === -1) {
          return [
            ...blocks,
            {
              id: `compaction-${event.compactionId}`,
              type: 'compaction',
              compactionId: event.compactionId,
              status: event.status,
              text: event.summaryText,
              error: event.error,
            },
          ];
        }
        const existing = blocks[idx] as Extract<MessageBlock, { type: 'compaction' }>;
        const next = blocks.slice();
        next[idx] = {
          ...existing,
          status: event.status,
          text: event.summaryText !== undefined ? event.summaryText : existing.text,
          error: event.error !== undefined ? event.error : existing.error,
        };
        return next;
      });
      return { ...snapshot, messages, updatedAt: timestamp };
    }

    case 'compaction_delta': {
      if (!event.text) return snapshot;
      const messages = updateLastAssistantMessage(snapshot.messages, timestamp, (blocks) => {
        const idx = blocks.findIndex(
          (b) => b.type === 'compaction' && b.compactionId === event.compactionId,
        );
        if (idx === -1) {
          return [
            ...blocks,
            {
              id: `compaction-${event.compactionId}`,
              type: 'compaction',
              compactionId: event.compactionId,
              status: 'in_progress',
              text: event.text,
            },
          ];
        }
        const existing = blocks[idx] as Extract<MessageBlock, { type: 'compaction' }>;
        const next = blocks.slice();
        next[idx] = { ...existing, text: `${existing.text ?? ''}${event.text}` };
        return next;
      });
      return { ...snapshot, messages, updatedAt: timestamp };
    }

    case 'notice': {
      const messages = updateLastAssistantMessage(snapshot.messages, timestamp, (blocks) => [
        ...blocks,
        {
          id: `notice-${blocks.length + 1}`,
          type: 'notice',
          level: event.level,
          title: event.title,
          description: event.description,
        },
      ]);
      return { ...snapshot, messages, updatedAt: timestamp };
    }

    default: {
      // An event the reducer does not know about must never corrupt the
      // snapshot: keep it as it is. The `never` assignment keeps the switch
      // exhaustive, so a new event variant breaks the build instead of being
      // silently ignored.
      const _exhaustive: never = event;
      return snapshot;
    }
  }
}
