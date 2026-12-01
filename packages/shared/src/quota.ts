import type { QuotaGroup } from './types/api.js';

/** Quota bucket ids look like `gemini-5h`, `3p-weekly`, `gemini-argon-wtu-weekly`. */
export function quotaBucketFamily(bucketId: string): string {
  return bucketId.replace(/-(5h|weekly)$/, '');
}

/**
 * Derives a stable group id from its bucket ids. All buckets of one group share
 * the same quota pool, so the shared family prefix is used; groups mixing
 * families fall back to a slug of the display name.
 */
export function quotaGroupId(bucketIds: string[], displayName: string): string {
  const families = [...new Set(bucketIds.map(quotaBucketFamily).filter(Boolean))];
  if (families.length === 1) return families[0]!;
  const slug = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'quota';
}

/** Maps an ACP model id onto the quota family that bills it. */
export function quotaFamilyForModel(modelId: string | null | undefined): string | null {
  const value = (modelId ?? '').trim().toLowerCase();
  if (!value) return null;
  if (value.includes('argon')) return 'gemini-argon';
  if (value.includes('gemini') || value.includes('orchestrator')) return 'gemini';
  if (
    value.startsWith('claude') ||
    value.startsWith('gpt') ||
    value.startsWith('perplexity') ||
    value.startsWith('o1') ||
    value.startsWith('o3') ||
    value.startsWith('o4')
  ) {
    return '3p';
  }
  return null;
}

/** True when the quota group bills the given model (Argon buckets stay separate from Gemini). */
export function quotaGroupMatchesModel(group: QuotaGroup, modelId: string | null | undefined): boolean {
  const family = quotaFamilyForModel(modelId);
  if (!family) return false;
  if (family === 'gemini-argon') return group.id.startsWith('gemini-argon');
  if (family === 'gemini') return group.id.startsWith('gemini') && !group.id.startsWith('gemini-argon');
  return group.id.startsWith(family);
}

/** Remaining share of a window in percent (0-100), or null when unknown. */
export function quotaRemainingPercent(remaining: number | null | undefined): number | null {
  if (typeof remaining !== 'number' || !Number.isFinite(remaining)) return null;
  return Math.round(Math.max(0, Math.min(1, remaining)) * 1000) / 10;
}

/**
 * Picks the headline percentage shown on the composer quota button.
 *
 * Defaults to Gemini's weekly remaining quota (ignoring non-Google 3P pools
 * and 5h burst windows when a Gemini weekly bucket is available), falling back
 * to Gemini's lowest active bucket and finally the lowest active bucket overall.
 */
export function pickPrimaryQuotaPercent(groups: QuotaGroup[]): number | null {
  const geminiGroup =
    groups.find((g) => g.id === 'gemini') ??
    groups.find((g) => g.id.startsWith('gemini') && !g.id.startsWith('gemini-argon'));

  if (geminiGroup) {
    const weekly = geminiGroup.buckets.find(
      (b) => !b.disabled && b.window === 'weekly' && quotaRemainingPercent(b.remaining) !== null,
    );
    if (weekly) return quotaRemainingPercent(weekly.remaining);

    const geminiPercents = geminiGroup.buckets
      .filter((b) => !b.disabled)
      .map((b) => quotaRemainingPercent(b.remaining))
      .filter((value): value is number => value !== null);
    if (geminiPercents.length > 0) return Math.min(...geminiPercents);
  }

  const allPercents = groups
    .flatMap((group) => group.buckets)
    .filter((bucket) => !bucket.disabled)
    .map((bucket) => quotaRemainingPercent(bucket.remaining))
    .filter((value): value is number => value !== null);
  return allPercents.length > 0 ? Math.min(...allPercents) : null;
}

/** Compact "3h 20m" style countdown until a quota window resets. */
export function formatQuotaCountdown(resetAt: string | null | undefined, now = Date.now()): string | null {
  if (!resetAt) return null;
  const target = Date.parse(resetAt);
  if (!Number.isFinite(target)) return null;
  const minutes = Math.round((target - now) / 60000);
  if (minutes <= 0) return '已重置';
  if (minutes < 60) return `${minutes} 分钟后重置`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest > 0 ? `${hours} 小时 ${rest} 分后重置` : `${hours} 小时后重置`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours > 0 ? `${days} 天 ${restHours} 小时后重置` : `${days} 天后重置`;
}
