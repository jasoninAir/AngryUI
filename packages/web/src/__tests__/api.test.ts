import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AUTH_WALL_EVENT } from '../lib/authWall';
import { api } from '../services/api';

/**
 * When the Cloudflare Access session expires, every `/api` call is answered
 * with a redirect to the login page. Without `redirect: 'manual'` the browser
 * follows it and hands back HTML, so the caller sees a JSON parse error and
 * the user sees a generic "failed to load" with no hint that signing in again
 * is all it takes.
 */

const original = {
  window: globalThis.window,
  fetch: globalThis.fetch,
};

describe('api auth-wall detection', () => {
  let events: string[];

  beforeEach(() => {
    events = [];
    const target = new EventTarget();
    target.addEventListener(AUTH_WALL_EVENT, () => events.push(AUTH_WALL_EVENT));
    globalThis.window = {
      addEventListener: (type: string, handler: EventListener) =>
        target.addEventListener(type, handler),
      removeEventListener: (type: string, handler: EventListener) =>
        target.removeEventListener(type, handler),
      dispatchEvent: (event: Event) => target.dispatchEvent(event),
    } as unknown as Window & typeof globalThis;
  });

  afterEach(() => {
    globalThis.window = original.window;
    globalThis.fetch = original.fetch;
    vi.restoreAllMocks();
  });

  it('fails with an explicit auth error when the origin answers with a redirect', async () => {
    globalThis.fetch = vi.fn(async () => ({
      type: 'opaqueredirect',
      status: 0,
      ok: false,
    })) as unknown as typeof fetch;

    await expect(api.fetchHealth()).rejects.toMatchObject({ code: 'AUTH_EXPIRED' });
    expect(events).toContain(AUTH_WALL_EVENT);
  });

  it('does not follow the redirect to the login page', async () => {
    const fetchMock = vi.fn(async () => ({ type: 'opaqueredirect', status: 0, ok: false }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(api.fetchWorkspaces()).rejects.toMatchObject({ code: 'AUTH_EXPIRED' });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/workspaces',
      expect.objectContaining({ redirect: 'manual' }),
    );
  });

  it('leaves ordinary server errors alone', async () => {
    globalThis.fetch = vi.fn(async () => ({
      type: 'basic',
      status: 500,
      ok: false,
      json: async () => ({ error: 'boom', code: 'INTERNAL_ERROR' }),
    })) as unknown as typeof fetch;

    await expect(api.fetchHealth()).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(events).toEqual([]);
  });
});
