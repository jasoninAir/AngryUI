import type { SequencedEvent } from './events.js';
import type { PromptMode, SessionOverviewItem } from './session.js';
import type { SessionSnapshot } from './snapshot.js';

export type ClientWsMessage =
  | {
      type: 'subscribe';
      sessionId: string;
      lastSeq?: number;
      epoch?: string;
    }
  | {
      type: 'unsubscribe';
      sessionId: string;
    }
  | {
      type: 'subscribe_overview';
    }
  | {
      type: 'prompt';
      sessionId: string;
      text: string;
      files?: string[];
      images?: Array<{ mimeType: string; data: string; name?: string }>;
      mode?: PromptMode;
    }
  | {
      type: 'permission_response';
      sessionId: string;
      requestId: string;
      optionId: string;
    }
  | {
      type: 'set_config';
      sessionId: string;
      configId: string;
      value: string;
    }
  | {
      type: 'cancel';
      sessionId: string;
    }
  | {
      type: 'queue_remove';
      sessionId: string;
      messageId: string;
    }
  | {
      type: 'queue_clear';
      sessionId: string;
    };

export type ServerWsMessage =
  | {
      type: 'ping';
    }
  | {
      type: 'overview_state';
      sessions: SessionOverviewItem[];
    }
  | {
      type: 'session_snapshot';
      snapshot: SessionSnapshot;
    }
  | {
      type: 'session_event';
      sessionId: string;
      seq: number;
      timestamp: string;
      event: SequencedEvent['event'];
    }
  | {
      type: 'subscribed';
      sessionId: string;
      lastSeq: number;
      replayed: number;
      epoch?: string;
    }
  | {
      type: 'error';
      sessionId?: string;
      code: string;
      message: string;
    };
