import { describe, expect, it } from 'vitest';
import { parseAutoCompactOverride } from '../src/autoCompact.js';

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
