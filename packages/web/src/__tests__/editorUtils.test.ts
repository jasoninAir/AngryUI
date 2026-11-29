import { describe, expect, it } from 'vitest';
import { applyIndent, countLines, isDirty } from '../components/drawer/editorUtils';

describe('applyIndent', () => {
  it('indents every line touched by the selection', () => {
    const text = 'alpha\nbeta\ngamma';
    const result = applyIndent(text, 0, text.length);
    expect(result.text).toBe('  alpha\n  beta\n  gamma');
  });

  it('indents a single line and keeps the caret after the inserted indent', () => {
    const text = 'alpha\nbeta';
    const result = applyIndent(text, 6, 6);
    expect(result.text).toBe('alpha\n  beta');
    expect(result.start).toBe(8);
    expect(result.end).toBe(8);
  });

  it('outdents a fully indented block', () => {
    const text = '  alpha\n  beta';
    const result = applyIndent(text, 0, text.length, true);
    expect(result.text).toBe('alpha\nbeta');
  });

  it('outdents only up to one indent level', () => {
    const text = '    alpha';
    const result = applyIndent(text, 0, text.length, true);
    expect(result.text).toBe('  alpha');
  });

  it('leaves blank lines untouched when outdenting', () => {
    const text = '  alpha\n\n  beta';
    const result = applyIndent(text, 0, text.length, true);
    expect(result.text).toBe('alpha\n\nbeta');
  });

  it('removes a leading tab as one indent level', () => {
    const text = '\talpha';
    const result = applyIndent(text, 0, text.length, true);
    expect(result.text).toBe('alpha');
  });

  it('keeps the caret inside the text bounds', () => {
    const text = 'alpha';
    const result = applyIndent(text, -5, 999);
    expect(result.text).toBe('  alpha');
    expect(result.start).toBeGreaterThanOrEqual(0);
    expect(result.end).toBeLessThanOrEqual(result.text.length);
  });
});

describe('isDirty', () => {
  it('detects changed content', () => {
    expect(isDirty('a', 'a')).toBe(false);
    expect(isDirty('a', 'b')).toBe(true);
  });
});

describe('countLines', () => {
  it('counts lines and treats an empty file as one line', () => {
    expect(countLines('')).toBe(1);
    expect(countLines('a')).toBe(1);
    expect(countLines('a\nb')).toBe(2);
    expect(countLines('a\n')).toBe(2);
  });
});
