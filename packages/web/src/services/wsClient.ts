import type { ClientWsMessage, ServerWsMessage } from '@agy-acp/shared';

import { onAuthWall } from '../lib/authWall';

export type WsConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'unauthorized';

export interface WsSessionCursor {
  lastSeq?: number;
  epoch?: string;
}

export interface WsClientCallbacks {
  onStatusChange: (status: WsConnectionStatus) => void;
  onMessage: (message: ServerWsMessage) => void;
  getLastCursor: (sessionId: string) => WsSessionCursor | undefined;
}

/**
 * Resilient WebSocket client with exponential backoff, immediate visibilitychange / online
 * reconnection, half-open socket watchdog, and automatic `lastSeq`+`epoch` replay on resume.
 */
export class AgyWsClient {
  private ws: WebSocket | null = null;
  private callbacks: WsClientCallbacks | null = null;
  private desiredSessionId: string | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private ackWatchdogTimer: number | null = null;
  private manuallyStopped = false;
  private listenersAttached = false;
  /** True when an auth wall (not the server) is answering the WebSocket handshake. */
  private authBlocked = false;
  /** Unsubscribe handle for the auth-wall listener installed on start(). */
  private detachAuthWall: (() => void) | null = null;

  start(callbacks: WsClientCallbacks): void {
    this.callbacks = callbacks;
    this.manuallyStopped = false;
    this.attachBrowserListeners();
    this.connect();
  }

  stop(): void {
    this.manuallyStopped = true;
    this.detachBrowserListeners();
    this.clearAckWatchdog();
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

  subscribeSession(sessionId: string, lastSeq?: number, epoch?: string): void {
    if (this.desiredSessionId && this.desiredSessionId !== sessionId) {
      this.send({ type: 'unsubscribe', sessionId: this.desiredSessionId });
    }
    this.desiredSessionId = sessionId;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({ type: 'subscribe', sessionId, lastSeq, epoch });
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
      this.authBlocked = false;
      this.clearAckWatchdog();
      this.callbacks?.onStatusChange('connected');
      this.send({ type: 'subscribe_overview' });
      if (this.desiredSessionId) {
        const cursor = this.callbacks?.getLastCursor(this.desiredSessionId);
        this.send({
          type: 'subscribe',
          sessionId: this.desiredSessionId,
          lastSeq: cursor?.lastSeq,
          epoch: cursor?.epoch,
        });
      }
    });

    socket.addEventListener('message', (event) => {
      if (this.ws !== socket || typeof event.data !== 'string') return;
      this.clearAckWatchdog();
      try {
        const parsed = JSON.parse(event.data) as ServerWsMessage;
        this.callbacks?.onMessage(parsed);
      } catch {
        // Ignore malformed server frame
      }
    });

    const onDisconnect = () => {
      if (this.ws !== socket) return;
      this.clearAckWatchdog();
      this.ws = null;
      if (this.manuallyStopped) {
        this.callbacks?.onStatusChange('disconnected');
        return;
      }
      // Reconnect first, classify second. The probe talks to the same origin
      // that just failed, so awaiting it before scheduling would stall the
      // reconnect for as long as the probe hangs — which is exactly when the
      // network is broken.
      this.scheduleReconnect();
      void this.probeAuthWall();
    };

    socket.addEventListener('close', onDisconnect);
    socket.addEventListener('error', onDisconnect);
  }

  /**
   * Tells an auth wall apart from a broken transport.
   *
   * An upstream auth gateway answers the `/ws` upgrade with an HTTP redirect to
   * its login page. A browser's WebSocket handshake cannot follow that, so the
   * socket simply fails and every retry fails the same way — the user only sees
   * "reconnecting". Probing a plain same-origin endpoint tells the two apart:
   * a redirect or 401/403 means the session expired and retrying is pointless
   * until the user signs in again.
   */
  private async probeAuthWall(): Promise<void> {
    const blocked = await this.isAuthBlocked();
    if (!blocked) return;
    this.markAuthBlocked();
  }

  /**
   * The socket is down and now we know why: a sign-in wall. Say so, and stop
   * hammering the gateway every few seconds.
   */
  private markAuthBlocked(): void {
    this.authBlocked = true;
    if (this.ws) return;
    this.callbacks?.onStatusChange('unauthorized');
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.scheduleReconnect();
    }
  }

  private async isAuthBlocked(): Promise<boolean> {
    try {
      const res = await fetch('/api/health', {
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(3000),
      });
      if (res.type === 'opaqueredirect' || res.status === 0) return true;
      return res.status === 401 || res.status === 403;
    } catch {
      return false;
    }
  }

  private scheduleReconnect(): void {
    if (this.manuallyStopped || this.reconnectTimer !== null) return;
    this.callbacks?.onStatusChange(this.authBlocked ? 'unauthorized' : 'reconnecting');
    const baseDelay = this.authBlocked ? 30_000 : Math.min(5000, 500 * 2 ** this.reconnectAttempt);
    const jitter = Math.floor(Math.random() * 200);
    this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 6);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, baseDelay + jitter);
  }

  private clearAckWatchdog(): void {
    if (this.ackWatchdogTimer !== null) {
      window.clearTimeout(this.ackWatchdogTimer);
      this.ackWatchdogTimer = null;
    }
  }

  /**
   * An API call ran into the upstream login wall, so the WebSocket handshake
   * is going to fail the same way. Say so instead of leaving the UI on
   * "reconnecting" and hammering the gateway every few seconds.
   */
  private readonly handleAuthWall = () => {
    this.markAuthBlocked();
  };

  private readonly handleVisibilityOrOnline = () => {
    if (this.manuallyStopped) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
      this.clearAckWatchdog();
      this.reconnectAttempt = 0;
      this.connect();
      return;
    }
    if (this.ws.readyState === WebSocket.OPEN) {
      // Catch up immediately and verify socket isn't half-open after mobile background sleep
      this.send({ type: 'subscribe_overview' });
      if (this.desiredSessionId) {
        const cursor = this.callbacks?.getLastCursor(this.desiredSessionId);
        this.send({
          type: 'subscribe',
          sessionId: this.desiredSessionId,
          lastSeq: cursor?.lastSeq,
          epoch: cursor?.epoch,
        });
      }
      this.clearAckWatchdog();
      const targetSocket = this.ws;
      this.ackWatchdogTimer = window.setTimeout(() => {
        this.ackWatchdogTimer = null;
        if (this.ws === targetSocket && !this.manuallyStopped) {
          this.ws = null;
          try {
            targetSocket.close();
          } catch {
            // Ignore
          }
          this.reconnectAttempt = 0;
          this.connect();
        }
      }, 5000);
    }
  };

  private attachBrowserListeners(): void {
    if (this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = true;
    window.addEventListener('online', this.handleVisibilityOrOnline);
    window.addEventListener('pageshow', this.handleVisibilityOrOnline);
    document.addEventListener('visibilitychange', this.handleVisibilityOrOnline);
    this.detachAuthWall = onAuthWall(this.handleAuthWall);
  }

  private detachBrowserListeners(): void {
    if (!this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = false;
    window.removeEventListener('online', this.handleVisibilityOrOnline);
    window.removeEventListener('pageshow', this.handleVisibilityOrOnline);
    document.removeEventListener('visibilitychange', this.handleVisibilityOrOnline);
    this.detachAuthWall?.();
    this.detachAuthWall = null;
  }
}

export const wsClient = new AgyWsClient();
