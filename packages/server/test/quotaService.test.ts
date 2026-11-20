import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { normalizeQuotaPayload, QuotaService } from '../src/quota/quotaService.js';

const UPSTREAM_PAYLOAD = {
  groups: [
    {
      displayName: 'Gemini Models',
      description: 'Models within this group: Gemini Flash, Gemini Pro',
      buckets: [
        {
          bucketId: 'gemini-weekly',
          displayName: 'Weekly Limit Remaining',
          window: 'weekly',
          resetTime: '2026-11-26T15:33:00Z',
          remainingFraction: 0.42,
        },
        {
          bucketId: 'gemini-5h',
          displayName: 'Five Hour Limit Remaining',
          window: '5h',
          resetTime: '2026-11-19T20:33:00Z',
          remainingFraction: 0.8,
        },
      ],
    },
    {
      displayName: 'Claude and GPT models',
      description: null,
      buckets: [
        {
          bucketId: '3p-5h',
          displayName: 'Five Hour Limit Remaining',
          window: '5h',
          resetTime: '2026-11-19T20:33:00Z',
          remainingFraction: 0.05,
        },
      ],
    },
  ],
  description: 'Within each group, models share a weekly limit and a 5-hour limit.',
};

describe('normalizeQuotaPayload', () => {
  it('maps groups, buckets and windows onto the shared DTO', () => {
    const groups = normalizeQuotaPayload(UPSTREAM_PAYLOAD);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.id).toBe('gemini');
    expect(groups[0]!.name).toBe('Gemini Models');
    expect(groups[0]!.buckets.map((bucket) => bucket.id)).toEqual(['gemini-weekly', 'gemini-5h']);
    expect(groups[0]!.buckets[0]!.remaining).toBeCloseTo(0.42);
    expect(groups[0]!.buckets[0]!.resetAt).toBe('2026-11-26T15:33:00.000Z');
    expect(groups[0]!.buckets[0]!.disabled).toBe(false);
    expect(groups[1]!.id).toBe('3p');
    expect(groups[1]!.description).toBeNull();
  });

  it('ignores malformed payloads and buckets without an id', () => {
    expect(normalizeQuotaPayload(null)).toEqual([]);
    expect(normalizeQuotaPayload({ groups: 'nope' })).toEqual([]);
    expect(normalizeQuotaPayload({ groups: [{ buckets: [{ remainingFraction: 1 }] }] })).toEqual([]);
  });

  it('clamps out-of-range fractions and drops invalid reset times', () => {
    const groups = normalizeQuotaPayload({
      groups: [
        {
          displayName: 'G',
          buckets: [
            { bucketId: 'g-5h', window: '5h', remainingFraction: 4, resetTime: 'not-a-date' },
          ],
        },
      ],
    });
    expect(groups[0]!.buckets[0]!.remaining).toBe(1);
    expect(groups[0]!.buckets[0]!.resetAt).toBeNull();
  });
});

describe('QuotaService', () => {
  let tmpDir: string;
  let tokenPath: string;
  const calls: Array<{ url: string; init: RequestInit }> = [];

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-quota-'));
    tokenPath = path.join(tmpDir, 'antigravity-oauth-token');
    calls.length = 0;
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function writeToken(payload: unknown): Promise<void> {
    await fs.writeFile(tokenPath, JSON.stringify(payload), 'utf8');
  }

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  function makeService(fetchImpl: typeof fetch, overrides: Record<string, unknown> = {}): QuotaService {
    return new QuotaService({
      tokenPath,
      clientVersion: '1.5.11',
      fetchImpl,
      // The desktop hub and the on-disk snapshot cache are machine-local
      // sources; keep both out of these unit tests.
      useLocalHub: false,
      snapshotPath: path.join(tmpDir, 'quota-snapshot.json'),
      ...overrides,
    });
  }

  it('returns quota groups for a signed-in machine', async () => {
    await writeToken({
      token: { access_token: 'secret-token', expiry: new Date(Date.now() + 3600_000).toISOString() },
    });
    const service = makeService(async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return jsonResponse(UPSTREAM_PAYLOAD);
    });

    const snapshot = await service.getSnapshot();
    expect(snapshot.available).toBe(true);
    expect(snapshot.groups).toHaveLength(2);
    expect(snapshot.updatedAt).not.toBeNull();

    const init = calls[0]!.init as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer secret-token');
    expect(headers['User-Agent']).toBe('antigravity/cli/1.5.11');
    expect(init.body).toBe('{}');
  });

  it('reports a missing credential instead of throwing', async () => {
    const service = makeService(async () => jsonResponse(UPSTREAM_PAYLOAD));
    const snapshot = await service.getSnapshot();
    expect(snapshot.available).toBe(false);
    expect(snapshot.reason).toBe('not_signed_in');
    expect(snapshot.groups).toEqual([]);
    expect(snapshot.message).toContain('agy acp --login');
  });

  it('reports an expired credential without calling the account API', async () => {
    await writeToken({
      token: { access_token: 'secret-token', expiry: new Date(Date.now() - 1000).toISOString() },
    });
    const service = makeService(async () => {
      calls.push({ url: 'called', init: {} });
      return jsonResponse(UPSTREAM_PAYLOAD);
    });
    const snapshot = await service.getSnapshot();
    expect(snapshot.available).toBe(false);
    expect(snapshot.reason).toBe('token_expired');
    expect(calls).toHaveLength(0);
  });

  it('maps upstream failures to an unavailable snapshot', async () => {
    await writeToken({ token: { access_token: 'secret-token' } });
    const service = makeService(async () => jsonResponse({ error: 'nope' }, 403));
    const snapshot = await service.getSnapshot();
    expect(snapshot.available).toBe(false);
    expect(snapshot.reason).toBe('token_expired');
  });

  it('falls back to the cached desktop snapshot when the hub is gone', async () => {
    const snapshotPath = path.join(tmpDir, 'quota-snapshot.json');
    await fs.writeFile(
      snapshotPath,
      JSON.stringify({
        available: true,
        source: 'app',
        groups: [
          {
            id: 'gemini',
            name: 'Gemini Models',
            description: null,
            buckets: [
              {
                id: 'gemini-weekly',
                label: 'Weekly',
                window: 'weekly',
                remaining: 0.234,
                resetAt: '2026-11-25T02:10:40.000Z',
                disabled: false,
              },
            ],
          },
        ],
        updatedAt: '2026-11-20T03:00:00.000Z',
      }),
      'utf8',
    );
    const service = new QuotaService({
      tokenPath,
      snapshotPath,
      clientVersion: '1.5.11',
      fetchImpl: async () => jsonResponse(UPSTREAM_PAYLOAD),
      useLocalHub: false,
    });
    const snapshot = await service.getSnapshot();
    expect(snapshot.stale).toBe(true);
    expect(snapshot.source).toBe('app');
    expect(snapshot.groups[0]!.buckets[0]!.remaining).toBeCloseTo(0.234);
  });

  it('serves the cached snapshot until the ttl expires', async () => {
    await writeToken({ token: { access_token: 'secret-token' } });
    const service = makeService(async () => {
      calls.push({ url: 'called', init: {} });
      return jsonResponse(UPSTREAM_PAYLOAD);
    });
    await service.getSnapshot();
    await service.getSnapshot();
    expect(calls).toHaveLength(1);
    await service.getSnapshot({ force: true });
    expect(calls).toHaveLength(2);
  });
});
