import { describe, expect, it } from 'vitest';
import { parseAutoCompactOverride, resolveAutoCompactThresholdTokens } from '../src/autoCompact.js';

describe('parseAutoCompactOverride', () => {
  it('treats an empty value as "use the CLI default"', () => {
    expect(parseAutoCompactOverride('')).toEqual({ ok: true, value: null });
    expect(parseAutoCompactOverride('   ')).toEqual({ ok: true, value: null });
  });

  it('passes a plain token count through', () => {
    expect(parseAutoCompactOverride('250000')).toEqual({ ok: true, value: '250000' });
  });

  it('expands the K and M shorthands', () => {
    expect(parseAutoCompactOverride('250K')).toEqual({ ok: true, value: '250000' });
    expect(parseAutoCompactOverride('250k')).toEqual({ ok: true, value: '250000' });
    expect(parseAutoCompactOverride('0.5M')).toEqual({ ok: true, value: '500000' });
    expect(parseAutoCompactOverride('1.5M')).toEqual({ ok: true, value: '1500000' });
  });

  it('keeps a window percentage as it is', () => {
    expect(parseAutoCompactOverride('30%')).toEqual({ ok: true, value: '30%' });
    expect(parseAutoCompactOverride('12.5%')).toEqual({ ok: true, value: '12.5%' });
  });

  it('rejects what it cannot read', () => {
    expect(parseAutoCompactOverride('soon').ok).toBe(false);
    expect(parseAutoCompactOverride('250 KB').ok).toBe(false);
    expect(parseAutoCompactOverride('0').ok).toBe(false);
    expect(parseAutoCompactOverride('130%').ok).toBe(false);
  });
});

describe('resolveAutoCompactThresholdTokens', () => {
  it('returns null when left empty or invalid', () => {
    expect(resolveAutoCompactThresholdTokens('', 1_000_000)).toBeNull();
    expect(resolveAutoCompactThresholdTokens('invalid', 1_000_000)).toBeNull();
  });

  it('resolves absolute and shorthand token counts without a window size', () => {
    expect(resolveAutoCompactThresholdTokens('250000')).toBe(250_000);
    expect(resolveAutoCompactThresholdTokens('300K')).toBe(300_000);
    expect(resolveAutoCompactThresholdTokens('0.5M')).toBe(500_000);
  });

  it('resolves percentage thresholds against the context window size', () => {
    expect(resolveAutoCompactThresholdTokens('30%', 1_000_000)).toBe(300_000);
    expect(resolveAutoCompactThresholdTokens('30%', null)).toBeNull();
    expect(resolveAutoCompactThresholdTokens('30%', 0)).toBeNull();
  });
});
