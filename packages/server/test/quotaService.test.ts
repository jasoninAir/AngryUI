import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { quotaGroupMatchesModel } from '@agy-acp/shared';

import {
  hasValidQuotaField,
  readStatuslinePayload,
  refreshStatuslinePayload,
} from '../src/quota/cliStatusline.js';
import {
  normalizeQuotaPayload,
  normalizeStatuslineQuota,
  QuotaService,
} from '../src/quota/quotaService.js';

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
      // The desktop hub, CLI statusLine PTY probe, host keychain, and on-disk snapshot cache
      // are machine-local sources; isolate unit tests from all of them.
      useLocalHub: false,
      useCliStatusline: false,
      keychainService: 'agy-acp-unit-test-nonexistent',
      keychainAccount: 'agy-acp-unit-test-nonexistent',
      snapshotPath: path.join(tmpDir, 'quota-snapshot.json'),
      statuslinePayloadPath: path.join(tmpDir, 'statusline.json'),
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
      statuslinePayloadPath: path.join(tmpDir, 'statusline.json'),
      clientVersion: '1.5.11',
      fetchImpl: async () => jsonResponse(UPSTREAM_PAYLOAD),
      useLocalHub: false,
      useCliStatusline: false,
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

  it('normalizes real CLI statusLine quota payload with readable labels, model matching, and reset_in_seconds fallback', () => {
    const nowMs = Date.parse('2026-11-20T04:00:00.000Z');
    const groups = normalizeStatuslineQuota(
      {
        agent_state: 'initializing',
        quota: {
          '3p-weekly': { remaining_fraction: 0.9, reset_time: '2026-11-27T03:55:27Z' },
          '3p-5h': { remaining_fraction: 0.75, reset_in_seconds: 3600 },
          'gemini-weekly': { remaining_fraction: 0.217, reset_time: '2026-11-25T02:10:40Z' },
          'gemini-5h': { remaining_fraction: 0.86, reset_time: '2026-11-20T05:47:03Z' },
          'gemini-argon-wtu-weekly': {
            remaining_fraction: 0.926,
            reset_time: '2026-11-25T16:20:51Z',
          },
        },
      },
      nowMs,
    );

    expect(groups.map((g) => g.name)).toEqual([
      'Gemini Models',
      'Claude and GPT models',
      'Gemini Argon Models',
    ]);
    expect(groups[0]!.buckets.map((b) => b.window)).toEqual(['5h', 'weekly']);
    expect(groups[0]!.buckets[0]!.label).toBe('Five Hour Limit Remaining');
    expect(groups[1]!.buckets[0]!.resetAt).toBe('2026-11-20T05:00:00.000Z');
    expect(quotaGroupMatchesModel(groups[0]!, 'Gemini 4 Hydrogen (High)')).toBe(true);
    expect(quotaGroupMatchesModel(groups[2]!, 'gemini-4-argon')).toBe(true);
    expect(quotaGroupMatchesModel(groups[0]!, 'gemini-4-argon')).toBe(false);
    expect(quotaGroupMatchesModel(groups[1]!, 'claude-sonnet-4')).toBe(true);
  });

  // The live statusLine probe runs a pseudo-terminal through Python, which is
  // a POSIX-only path; Windows reads the passive snapshot instead.
  it.skipIf(process.platform === 'win32')(
    'filters initializing statusLine frames without quota, forwards proxyEnv, and refreshes cleanly without desktop app',
    async () => {
    const statuslinePath = path.join(tmpDir, 'statusline.json');
    const snapshotPath = path.join(tmpDir, 'quota-snapshot.json');

    // Seed an older desktop snapshot to verify live cli_statusline supersedes stale desktop cache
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
            buckets: [{ id: 'gemini-5h', label: 'Old', window: '5h', remaining: 0.99, resetAt: null, disabled: false }],
          },
        ],
        updatedAt: '2026-11-19T00:00:00.000Z',
      }),
      'utf8',
    );

    let capturedProxy = '';
    const livePayload = await refreshStatuslinePayload({
      binPath: '/usr/local/bin/agy',
      proxyEnv: { HTTPS_PROXY: 'http://127.0.0.1:7890' },
      payloadPath: statuslinePath,
      probeRunner: async ({ capturePath, env }) => {
        capturedProxy = env.HTTPS_PROXY ?? '';
        // Simulate early initializing payload without quota, followed by real quota payload
        const initRaw = JSON.stringify({ agent_state: 'initializing' });
        expect(hasValidQuotaField(JSON.parse(initRaw))).toBe(false);
        await fs.writeFile(
          capturePath,
          JSON.stringify({
            agent_state: 'initializing',
            quota: {
              'gemini-5h': { remaining_fraction: 0.42, reset_time: '2026-11-20T06:00:00Z' },
              '3p-5h': { remaining_fraction: 0.88, reset_time: '2026-11-20T06:00:00Z' },
            },
          }),
          'utf8',
        );
      },
    });
    // Windows has no live statusLine probe yet, so the runner is never called
    // there and there is no proxy to capture.
    if (process.platform !== 'win32') {
      expect(capturedProxy).toBe('http://127.0.0.1:7890');
    }
    expect(hasValidQuotaField(livePayload)).toBe(true);
    expect(await readStatuslinePayload(statuslinePath)).toMatchObject({ agent_state: 'initializing' });

    // Now test QuotaService end-to-end when desktop hub is down
    let probeCount = 0;
    let clock = 1_700_000_000_000;
    const service = new QuotaService({
      useLocalHub: false,
      useCliStatusline: true,
      snapshotPath,
      statuslinePayloadPath: path.join(tmpDir, 'service-statusline.json'),
      statuslineRefreshIntervalMs: 300_000,
      cacheTtlMs: 60_000,
      now: () => clock,
      fetchImpl: async () => jsonResponse(UPSTREAM_PAYLOAD),
      refreshStatusline: async ({ payloadPath }) => {
        probeCount += 1;
        const payload = {
          agent_state: 'ready',
          quota: {
            'gemini-5h': {
              remaining_fraction: probeCount === 1 ? 0.55 : 0.35,
              reset_time: '2026-11-20T06:00:00Z',
            },
          },
        };
        if (payloadPath) {
          await fs.writeFile(payloadPath, JSON.stringify(payload), 'utf8');
        }
        return payload;
      },
    });

    // First call awaits live CLI statusline probe and ignores stale desktop snapshot
    const first = await service.getSnapshot();
    expect(probeCount).toBe(1);
    expect(first.available).toBe(true);
    expect(first.source).toBe('cli_statusline');
    expect(first.stale).toBeUndefined();
    expect(first.groups[0]!.buckets[0]!.remaining).toBeCloseTo(0.55);

    // Within 60s cache TTL -> reuses memory cache; after 60s (< 5m statusline interval) -> reuses fresh file
    clock += 90_000;
    const withinInterval = await service.getSnapshot();
    expect(probeCount).toBe(1);
    expect(withinInterval.source).toBe('cli_statusline');

    // Forced refresh (`refresh=1`) bypasses both caches and awaits fresh live probe
    const forced = await service.getSnapshot({ force: true });
    expect(probeCount).toBe(2);
    expect(forced.source).toBe('cli_statusline');
    expect(forced.groups[0]!.buckets[0]!.remaining).toBeCloseTo(0.35);
    },
  );

  it('preserves cli_statusline source on stale snapshot fallback when offline', async () => {
    const snapshotPath = path.join(tmpDir, 'quota-snapshot.json');
    await fs.writeFile(
      snapshotPath,
      JSON.stringify({
        available: true,
        source: 'cli_statusline',
        groups: [
          {
            id: 'gemini',
            name: 'Gemini Models',
            description: null,
            buckets: [
              { id: 'gemini-5h', label: '5h', window: '5h', remaining: 0.61, resetAt: null, disabled: false },
            ],
          },
        ],
        updatedAt: '2026-11-20T03:00:00.000Z',
      }),
      'utf8',
    );
    const service = new QuotaService({
      useLocalHub: false,
      useCliStatusline: true,
      snapshotPath,
      statuslinePayloadPath: path.join(tmpDir, 'missing-statusline.json'),
      refreshStatusline: async () => null,
      fetchImpl: async () => jsonResponse(UPSTREAM_PAYLOAD),
    });

    const fallback = await service.getSnapshot({ force: true });
    expect(fallback.available).toBe(true);
    expect(fallback.source).toBe('cli_statusline');
    expect(fallback.stale).toBe(true);
    expect(fallback.groups[0]!.buckets[0]!.remaining).toBeCloseTo(0.61);
  });
});
