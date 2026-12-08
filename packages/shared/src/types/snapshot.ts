import type {
  ChatAttachmentFile,
  ChatAttachmentImage,
  QueuedPromptView,
  ToolLocation,
} from './events.js';
import type {
  AvailableCommand,
  ConfigOption,
  ContextUsage,
  PendingPermission,
  SessionStatus,
} from './session.js';

export type MessageBlock =
  | {
      id: string;
      type: 'thought';
      text: string;
    }
  | {
      id: string;
      type: 'text';
      text: string;
    }
  | {
      id: string;
      type: 'image';
      mimeType: string;
      data?: string;
      uri?: string;
      alt?: string;
    }
  | {
      id: string;
      type: 'tool_call';
      toolCallId: string;
      title: string;
      kind?: string;
      status: string;
      rawInput?: unknown;
      rawOutput?: unknown;
      content?: unknown;
      locations?: ToolLocation[];
    }
  | {
      id: string;
      type: 'unknown_event';
      rawType: string;
      payload: unknown;
    }
  | {
      id: string;
      type: 'compaction';
      compactionId: string;
      /** `in_progress` | `completed` | `failed` | `cancelled`. */
      status: string;
      /** The summary the agent wrote for the compaction, when it sent one. */
      text?: string;
      error?: string;
    }
  | {
      id: string;
      type: 'notice';
      /** `info` | `warning` | `error`. */
      level: string;
      title: string;
      description?: string;
    };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  timestamp: string;
  text?: string;
  files?: ChatAttachmentFile[];
  images?: ChatAttachmentImage[];
  blocks?: MessageBlock[];
  stopReason?: string;
  /** Model config value in effect when this turn was started. */
  modelId?: string;
}

export interface SessionErrorInfo {
  message: string;
  isAuthError?: boolean;
  recoverable?: boolean;
  timestamp: string;
}

export interface SessionSnapshot {
  sessionId: string;
  workspaceId: string | null;
  cwd: string;
  additionalDirectories: string[];
  title: string;
  status: SessionStatus;
  isLoaded: boolean;
  epoch: string;
  latestSeq: number;
  messages: ChatMessage[];
  /** Total message count on the server when `messages` has been tail-trimmed. */
  totalMessages?: number;
  /** True when earlier messages exist on the server prior to `messages[0]`. */
  hasMoreMessages?: boolean;
  queuedPrompts: QueuedPromptView[];
  configOptions: ConfigOption[];
  availableCommands: AvailableCommand[];
  usage: ContextUsage | null;
  pendingPermission: PendingPermission | null;
  pendingPermissions: PendingPermission[];
  error: SessionErrorInfo | null;
  updatedAt: string | null;
}
