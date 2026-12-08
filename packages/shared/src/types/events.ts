import type {
  AvailableCommand,
  ConfigOption,
  ContextUsage,
  PendingPermission,
  SessionStatus,
} from './session.js';

export interface ChatAttachmentFile {
  path: string;
  name: string;
  size?: number;
}

export interface ChatAttachmentImage {
  mimeType: string;
  data: string;
  name?: string;
}

export interface QueuedPromptView {
  messageId: string;
  text: string;
  files?: ChatAttachmentFile[];
  images?: ChatAttachmentImage[];
  enqueuedAt: string;
}

export interface ToolLocation {
  path: string;
  line?: number;
}

export type DomainEvent =
  | {
      type: 'user_message';
      messageId: string;
      text: string;
      files?: ChatAttachmentFile[];
      images?: ChatAttachmentImage[];
      timestamp: string;
    }
  | {
      type: 'thought_delta';
      delta: string;
    }
  | {
      type: 'text_delta';
      delta: string;
    }
  | {
      type: 'image_delta';
      mimeType: string;
      data?: string;
      uri?: string;
      alt?: string;
    }
  | {
      type: 'tool_call';
      toolCallId: string;
      title?: string;
      kind?: string;
      status?: string;
      rawInput?: unknown;
      rawOutput?: unknown;
      content?: unknown;
      locations?: ToolLocation[];
    }
  | {
      type: 'permission_request';
      permission: PendingPermission;
    }
  | {
      type: 'permission_resolved';
      requestId: string;
      optionId: string;
      outcome: 'selected' | 'cancelled';
    }
  | {
      type: 'commands_updated';
      commands: AvailableCommand[];
    }
  | {
      type: 'config_updated';
      configOptions: ConfigOption[];
    }
  | {
      type: 'usage_updated';
      usage: ContextUsage;
    }
  | {
      type: 'status_changed';
      status: SessionStatus;
      reason?: string;
    }
  | {
      type: 'model_used';
      modelId: string;
    }
  | {
      type: 'turn_completed';
      stopReason?: string;
    }
  | {
      type: 'session_error';
      message: string;
      isAuthError?: boolean;
      recoverable?: boolean;
    }
  | {
      type: 'queue_updated';
      prompts: QueuedPromptView[];
    }
  | {
      type: 'compaction_update';
      compactionId: string;
      status: string;
      summaryText?: string;
      error?: string;
    }
  | {
      type: 'compaction_delta';
      compactionId: string;
      text: string;
    }
  | {
      type: 'notice';
      level: string;
      title: string;
      description?: string;
    }
  | {
      type: 'unknown_event';
      rawType: string;
      payload: unknown;
    };

export interface SequencedEvent {
  seq: number;
  timestamp: string;
  event: DomainEvent;
}
