import type { DiffSummaryResponse } from '@agy-acp/shared';

const STORAGE_KEY = 'agy_acp_seen_diffs_v1';
const MAX_STORED_ENTRIES = 50;

/**
 * Compute a deterministic fingerprint representing the current set of git changes
 * so the UI can hide the Changes badge after viewing and surface it again only
 * when files or diff counts actually change.
 */
export function diffSummaryFingerprint(summary: DiffSummaryResponse | null): string | null {
  if (!summary || !summary.isGitRepo || summary.files.length === 0) {
    return null;
  }
  const normalized = [...summary.files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map(
      (f) =>
        `${f.path}|${f.oldPath ?? ''}|${f.status}|${f.additions}|${f.deletions}|${f.isBinary ? '1' : '0'}`,
    );
  return JSON.stringify([summary.branch ?? '', normalized]);
}

/**
 * Return the number of changed files that are still unseen for a session, or `0`
 * once the user has opened the Changes tab for this exact change fingerprint.
 */
export function countUnseenChanges(
  summary: DiffSummaryResponse | null,
  acknowledgedFingerprint: string | undefined,
): number {
  const fingerprint = diffSummaryFingerprint(summary);
  if (!fingerprint || fingerprint === acknowledgedFingerprint) {
    return 0;
  }
  return summary!.files.length;
}

export function readStoredSeenDiffs(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') {
        result[k] = v;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function writeStoredSeenDiffs(map: Record<string, string>): void {
  try {
    const entries = Object.entries(map);
    const trimmed =
      entries.length > MAX_STORED_ENTRIES
        ? Object.fromEntries(entries.slice(entries.length - MAX_STORED_ENTRIES))
        : map;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota / security errors
  }
}
