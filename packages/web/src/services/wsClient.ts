import type { ClientWsMessage, ServerWsMessage } from '@agy-acp/shared';

export type WsConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface WsClientCallbacks {
  onStatusChange: (status: WsConnectionStatus) => void;
  onMessage: (message: ServerWsMessage) => void;
  getLastSeq: (sessionId: string) => number | undefined;
}

/**
 * Resilient WebSocket client with exponential backoff, immediate visibilitychange / online
 * reconnection, and automatic `lastSeq` incremental delta replay on resume.
 */
export class AgyWsClient {
  private ws: WebSocket | null = null;
  private callbacks: WsClientCallbacks | null = null;
  private desiredSessionId: string | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private manuallyStopped = false;
  private listenersAttached = false;

  start(callbacks: WsClientCallbacks): void {
    this.callbacks = callbacks;
    this.manuallyStopped = false;
    this.attachBrowserListeners();
    this.connect();
  }

  stop(): void {
    this.manuallyStopped = true;
    this.detachBrowserListeners();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.callbacks?.onStatusChange('disconnected');
  }

  subscribeSession(sessionId: string, lastSeq?: number): void {
    if (this.desiredSessionId && this.desiredSessionId !== sessionId) {
      this.send({ type: 'unsubscribe', sessionId: this.desiredSessionId });
    }
    this.desiredSessionId = sessionId;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({ type: 'subscribe', sessionId, lastSeq });
    }
  }

  clearActiveSession(): void {
    if (this.desiredSessionId) {
      this.send({ type: 'unsubscribe', sessionId: this.desiredSessionId });
      this.desiredSessionId = null;
    }
  }

  send(message: ClientWsMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(message));
    return true;
  }

  private getWsUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }

  private connect(): void {
    if (this.manuallyStopped) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.callbacks?.onStatusChange(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
    const socket = new WebSocket(this.getWsUrl());
    this.ws = socket;

    socket.addEventListener('open', () => {
      if (this.ws !== socket) return;
      this.reconnectAttempt = 0;
      this.callbacks?.onStatusChange('connected');
      this.send({ type: 'subscribe_overview' });
      if (this.desiredSessionId) {
        const lastSeq = this.callbacks?.getLastSeq(this.desiredSessionId);
        this.send({ type: 'subscribe', sessionId: this.desiredSessionId, lastSeq });
      }
    });

    socket.addEventListener('message', (event) => {
      if (this.ws !== socket || typeof event.data !== 'string') return;
      try {
        const parsed = JSON.parse(event.data) as ServerWsMessage;
        this.callbacks?.onMessage(parsed);
      } catch {
        // Ignore malformed server frame
      }
    });

    const onDisconnect = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      if (this.manuallyStopped) {
        this.callbacks?.onStatusChange('disconnected');
        return;
      }
      this.scheduleReconnect();
    };

    socket.addEventListener('close', onDisconnect);
    socket.addEventListener('error', onDisconnect);
  }

  private scheduleReconnect(): void {
    if (this.manuallyStopped || this.reconnectTimer !== null) return;
    this.callbacks?.onStatusChange('reconnecting');
    const baseDelay = Math.min(5000, 500 * 2 ** this.reconnectAttempt);
    const jitter = Math.floor(Math.random() * 200);
    this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 6);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, baseDelay + jitter);
  }

  private readonly handleVisibilityOrOnline = () => {
    if (this.manuallyStopped) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
      this.reconnectAttempt = 0;
      this.connect();
      return;
    }
    if (this.ws.readyState === WebSocket.OPEN) {
      // Catch up immediately in case OS paused socket timers in background without closing TCP
      this.send({ type: 'subscribe_overview' });
      if (this.desiredSessionId) {
        const lastSeq = this.callbacks?.getLastSeq(this.desiredSessionId);
        this.send({ type: 'subscribe', sessionId: this.desiredSessionId, lastSeq });
      }
    }
  };

  private attachBrowserListeners(): void {
    if (this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = true;
    window.addEventListener('online', this.handleVisibilityOrOnline);
    document.addEventListener('visibilitychange', this.handleVisibilityOrOnline);
  }

  private detachBrowserListeners(): void {
    if (!this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = false;
    window.removeEventListener('online', this.handleVisibilityOrOnline);
    document.removeEventListener('visibilitychange', this.handleVisibilityOrOnline);
  }
}

export const wsClient = new AgyWsClient();
