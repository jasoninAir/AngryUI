import { describe, expect, it } from 'vitest';
import { pickPrimaryQuotaPercent } from '../src/quota.js';
import type { QuotaGroup } from '../src/types/api.js';

describe('pickPrimaryQuotaPercent', () => {
  it('prefers Gemini weekly quota over lower 3P (Claude) or 5h buckets', () => {
    const groups: QuotaGroup[] = [
      {
        id: '3p',
        displayName: 'Claude / 3P',
        buckets: [
          { id: '3p-5h', label: '5h', window: '5h', remaining: 0.1, resetAt: null },
          { id: '3p-weekly', label: 'Weekly', window: 'weekly', remaining: 0.315, resetAt: null },
        ],
      },
      {
        id: 'gemini',
        displayName: 'Gemini',
        buckets: [
          { id: 'gemini-5h', label: '5h', window: '5h', remaining: 0.85, resetAt: null },
          { id: 'gemini-weekly', label: 'Weekly', window: 'weekly', remaining: 0.9995, resetAt: null },
        ],
      },
    ];

    expect(pickPrimaryQuotaPercent(groups)).toBe(100);
  });

  it('falls back to another active Gemini bucket when Gemini weekly is missing', () => {
    const groups: QuotaGroup[] = [
      {
        id: '3p',
        displayName: 'Claude / 3P',
        buckets: [{ id: '3p-weekly', label: 'Weekly', window: 'weekly', remaining: 0.2, resetAt: null }],
      },
      {
        id: 'gemini',
        displayName: 'Gemini',
        buckets: [{ id: 'gemini-5h', label: '5h', window: '5h', remaining: 0.72, resetAt: null }],
      },
    ];

    expect(pickPrimaryQuotaPercent(groups)).toBe(72);
  });

  it('falls back to the lowest active bucket when no Gemini group exists', () => {
    const groups: QuotaGroup[] = [
      {
        id: '3p',
        displayName: 'Claude / 3P',
        buckets: [{ id: '3p-weekly', label: 'Weekly', window: 'weekly', remaining: 0.4, resetAt: null }],
      },
    ];

    expect(pickPrimaryQuotaPercent(groups)).toBe(40);
    expect(pickPrimaryQuotaPercent([])).toBeNull();
  });
});
