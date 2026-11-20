import { describe, expect, it } from 'vitest';
import { toPlainText } from '../lib/copyText';

describe('toPlainText', () => {
  it('strips headings, emphasis, inline code and links', () => {
    expect(toPlainText('# Title\n\nThis is **bold** and `code`.\n\nSee [docs](https://example.com).')).toBe(
      'Title\n\nThis is bold and code.\n\nSee docs (https://example.com).',
    );
  });

  it('keeps code contents without the fences', () => {
    expect(toPlainText('Run:\n\n```ts\nconst a = 1;\n```\n\nDone.')).toBe(
      'Run:\n\nconst a = 1;\n\nDone.',
    );
  });

  it('collapses excess blank lines and trims', () => {
    expect(toPlainText('\n\n\nA\n\n\n\nB\n\n\n')).toBe('A\n\nB');
  });

  it('turns images into their alt text and drops horizontal rules', () => {
    expect(toPlainText('![diagram](x.png)\n\n---\n\n> quoted')).toBe('diagram\n\nquoted');
  });
});
