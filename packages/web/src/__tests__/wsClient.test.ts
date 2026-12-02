import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_WALL_EVENT } from '../lib/authWall';
import type { WsConnectionStatus } from '../services/wsClient';

/**
 * The upstream access gateway answers the `/ws` upgrade with a login redirect.
 * A browser cannot follow that redirect inside a WebSocket handshake, so the
 * socket fails on every attempt and the user only ever sees "reconnecting".
 */

class FakeWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSING = 2;
  static CLOSED = 3;

  readyState = FakeWebSocket.CONNECTING;
  readonly url: string;
  private readonly listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  static instances: FakeWebSocket[] = [];

  addEventListener(type: string, fn: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(): void {}

  send(): void {}

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
  }

  emit(type: string, event: unknown): void {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
}

const original = {
  window: globalThis.window,
  document: globalThis.document,
  WebSocket: globalThis.WebSocket,
  fetch: globalThis.fetch,
};

describe('AgyWsClient auth-wall detection', () => {
  let statuses: WsConnectionStatus[];
  let windowTarget: EventTarget;

  beforeEach(() => {
    FakeWebSocket.instances = [];
    statuses = [];
    windowTarget = new EventTarget();
    globalThis.window = {
      location: { protocol: 'https:', host: 'agy.example.com' },
      addEventListener: (type: string, handler: EventListener) =>
        windowTarget.addEventListener(type, handler),
      removeEventListener: (type: string, handler: EventListener) =>
        windowTarget.removeEventListener(type, handler),
      dispatchEvent: (event: Event) => windowTarget.dispatchEvent(event),
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
      clearTimeout: (id: number) => clearTimeout(id),
    } as unknown as Window & typeof globalThis;
    globalThis.document = {
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as Document;
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.window = original.window;
    globalThis.document = original.document;
    globalThis.WebSocket = original.WebSocket;
    globalThis.fetch = original.fetch;
    vi.restoreAllMocks();
  });

  async function startAndFail(probe: () => Promise<unknown>): Promise<void> {
    globalThis.fetch = vi.fn(probe) as unknown as typeof fetch;
    const { AgyWsClient } = await import('../services/wsClient');
    const client = new AgyWsClient();
    client.start({
      onStatusChange: (status) => statuses.push(status),
      onMessage: () => {},
      getLastCursor: () => undefined,
    });
    const socket = FakeWebSocket.instances[0];
    if (!socket) throw new Error('the client did not open a socket');
    socket.readyState = FakeWebSocket.CLOSED;
    socket.emit('error', new Event('error'));
    // The probe is async; let the classification settle.
    await new Promise((resolve) => setTimeout(resolve, 20));
    client.stop();
  }

  it('reports an expired sign-in when the origin answers with a redirect', async () => {
    await startAndFail(async () => ({ type: 'opaqueredirect', status: 0, ok: false }));
    expect(statuses).toContain('unauthorized');
  });

  it('reports an expired sign-in when the origin answers 401 or 403', async () => {
    await startAndFail(async () => ({ type: 'basic', status: 401, ok: false }));
    expect(statuses).toContain('unauthorized');
  });

  it('keeps reconnecting when the server itself is reachable', async () => {
    await startAndFail(async () => ({ type: 'basic', status: 200, ok: true }));
    expect(statuses).toContain('reconnecting');
    expect(statuses).not.toContain('unauthorized');
  });

  it('keeps reconnecting when the network is down', async () => {
    await startAndFail(async () => {
      throw new Error('network down');
    });
    expect(statuses).toContain('reconnecting');
    expect(statuses).not.toContain('unauthorized');
  });

  it('reports an expired sign-in when an API call hits the login wall', async () => {
    globalThis.fetch = vi.fn(async () => ({ type: 'basic', status: 200, ok: true })) as unknown as typeof fetch;
    const { AgyWsClient } = await import('../services/wsClient');
    const client = new AgyWsClient();
    client.start({
      onStatusChange: (status) => statuses.push(status),
      onMessage: () => {},
      getLastCursor: () => undefined,
    });
    const socket = FakeWebSocket.instances[0];
    if (!socket) throw new Error('the client did not open a socket');
    socket.readyState = FakeWebSocket.CLOSED;
    socket.emit('error', new Event('error'));

    windowTarget.dispatchEvent(new Event(AUTH_WALL_EVENT));

    expect(statuses).toContain('unauthorized');
    client.stop();
  });
});
