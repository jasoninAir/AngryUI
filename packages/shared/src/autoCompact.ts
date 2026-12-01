/**
 * Auto-compact threshold: how much context the agent may use before it
 * compresses the conversation on its own.
 *
 * The value is configured by the user and handed to the `agy acp` worker
 * through an environment variable, so the agent decides when to compact
 * without the console ever touching the prompt.
 */
export const AUTO_COMPACT_ENV_VAR = 'AGY_CLI_AUTO_COMPACT_OVERRIDE';

/** Context usage from which the console warns that a compact would help. */
export const CONTEXT_WARN_TOKENS = 120_000;

/** Context usage from which the console offers the compact shortcuts. */
export const CONTEXT_CRITICAL_TOKENS = 180_000;

export type AutoCompactOverride =
  | { ok: true; /** The value to hand to the CLI; null means "use its default". */ value: string | null }
  | { ok: false; error: string };

const PLAIN_NUMBER = /^\d+$/;
const K_OR_M = /^(\d+(?:\.\d+)?)([kKmM])$/;
const PERCENT = /^(\d+(?:\.\d+)?)%$/;

/**
 * Reads the user's auto-compact setting.
 *
 * An empty value means "let the CLI decide". A plain token count is passed
 * through, `250K` and `0.5M` are turned into the token count they stand for,
 * and a percentage is left alone because it depends on the model's window.
 */
export function parseAutoCompactOverride(raw: string): AutoCompactOverride {
  const value = raw.trim();
  if (value === '') return { ok: true, value: null };

  if (PLAIN_NUMBER.test(value)) {
    const tokens = Number(value);
    if (tokens <= 0) return { ok: false, error: 'The token count must be greater than zero' };
    return { ok: true, value: String(tokens) };
  }

  const scaled = K_OR_M.exec(value);
  if (scaled) {
    const amount = Number(scaled[1]);
    const factor = scaled[2]!.toLowerCase() === 'k' ? 1_000 : 1_000_000;
    const tokens = Math.round(amount * factor);
    if (tokens <= 0) return { ok: false, error: 'The token count must be greater than zero' };
    return { ok: true, value: String(tokens) };
  }

  const percent = PERCENT.exec(value);
  if (percent) {
    const amount = Number(percent[1]);
    if (amount <= 0 || amount > 100) {
      return { ok: false, error: 'The percentage must be between 0 and 100' };
    }
    return { ok: true, value: `${amount}%` };
  }

  return {
    ok: false,
    error: 'Use a token count (250000), a shorthand (250K, 0.5M) or a window percentage (30%)',
  };
}

/**
 * Resolves the user's auto-compact setting into a concrete token threshold for a
 * given context window size. Returns `null` when left to the CLI default or when
 * a percentage is configured without a known positive window size.
 */
export function resolveAutoCompactThresholdTokens(
  raw: string,
  windowSize?: number | null,
): number | null {
  const parsed = parseAutoCompactOverride(raw);
  if (!parsed.ok || parsed.value === null) return null;
  if (parsed.value.endsWith('%')) {
    if (typeof windowSize !== 'number' || !Number.isFinite(windowSize) || windowSize <= 0) {
      return null;
    }
    const percent = Number(parsed.value.slice(0, -1));
    return Math.round((percent / 100) * windowSize);
  }
  const tokens = Number(parsed.value);
  return Number.isFinite(tokens) && tokens > 0 ? tokens : null;
}
