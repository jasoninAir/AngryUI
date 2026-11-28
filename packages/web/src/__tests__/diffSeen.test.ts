import type { DiffSummaryResponse } from '@agy-acp/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  countUnseenChanges,
  diffSummaryFingerprint,
  readStoredSeenDiffs,
  writeStoredSeenDiffs,
} from '../lib/diffSeen';

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeSummary(overrides?: Partial<DiffSummaryResponse>): DiffSummaryResponse {
  return {
    isGitRepo: true,
    branch: 'main',
    files: [
      { path: 'src/b.ts', status: 'modified', additions: 4, deletions: 1 },
      { path: 'src/a.ts', status: 'added', additions: 10, deletions: 0 },
    ],
    ...overrides,
  };
}

describe('diffSeen', () => {
  it('returns null fingerprint and zero unseen count for null, non-git, or clean summaries', () => {
    expect(diffSummaryFingerprint(null)).toBeNull();
    expect(countUnseenChanges(null, undefined)).toBe(0);

    const nonGit = makeSummary({ isGitRepo: false });
    expect(diffSummaryFingerprint(nonGit)).toBeNull();
    expect(countUnseenChanges(nonGit, undefined)).toBe(0);

    const clean = makeSummary({ files: [] });
    expect(diffSummaryFingerprint(clean)).toBeNull();
    expect(countUnseenChanges(clean, undefined)).toBe(0);
  });

  it('produces identical fingerprints regardless of input file order', () => {
    const first = makeSummary();
    const reordered = makeSummary({
      files: [first.files[1]!, first.files[0]!],
    });
    expect(diffSummaryFingerprint(first)).toBe(diffSummaryFingerprint(reordered));
  });

  it('clears unseen count once acknowledged and surfaces again when diff contents change', () => {
    const initial = makeSummary();
    expect(countUnseenChanges(initial, undefined)).toBe(2);

    const seenFp = diffSummaryFingerprint(initial)!;
    expect(countUnseenChanges(initial, seenFp)).toBe(0);

    // Same file count, different addition count or status -> unseen badge returns
    const updatedCounts = makeSummary({
      files: [
        { path: 'src/b.ts', status: 'modified', additions: 5, deletions: 1 },
        { path: 'src/a.ts', status: 'added', additions: 10, deletions: 0 },
      ],
    });
    expect(countUnseenChanges(updatedCounts, seenFp)).toBe(2);

    // File added -> unseen badge reflects updated count
    const addedFile = makeSummary({
      files: [...initial.files, { path: 'src/c.ts', status: 'untracked', additions: 0, deletions: 0 }],
    });
    expect(countUnseenChanges(addedFile, seenFp)).toBe(3);
  });

  it('persists and sanitizes seen diffs in localStorage safely', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });

    expect(readStoredSeenDiffs()).toEqual({});

    writeStoredSeenDiffs({ 's-1': 'fp-1', 's-2': 'fp-2' });
    expect(readStoredSeenDiffs()).toEqual({ 's-1': 'fp-1', 's-2': 'fp-2' });

    // Malformed / non-string entries are ignored safely
    store.set('agy_acp_seen_diffs_v1', '{"s-1":"fp-1","bad":123}');
    expect(readStoredSeenDiffs()).toEqual({ 's-1': 'fp-1' });

    store.set('agy_acp_seen_diffs_v1', 'not-json');
    expect(readStoredSeenDiffs()).toEqual({});

    // Caps stored entries to last 50
    const many: Record<string, string> = {};
    for (let i = 0; i < 65; i += 1) {
      many[`s-${i}`] = `fp-${i}`;
    }
    writeStoredSeenDiffs(many);
    const readBack = readStoredSeenDiffs();
    expect(Object.keys(readBack)).toHaveLength(50);
    expect(readBack['s-0']).toBeUndefined();
    expect(readBack['s-64']).toBe('fp-64');
  });
});
