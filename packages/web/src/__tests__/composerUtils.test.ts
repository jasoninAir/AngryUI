import { describe, expect, it } from 'vitest';
import {
  IME_COMPOSITION_KEY_CODE,
  composerControls,
  contextLevel,
  detectTrigger,
  filterCommands,
  isComposerSendShortcut,
  isImeComposingEvent,
  replaceTriggerToken,
  resolveEnterSendMode,
} from '../components/composer/composerUtils';

describe('detectTrigger', () => {
  describe('slash command trigger', () => {
    it('detects a slash typed at the very start of the input', () => {
      expect(detectTrigger('/', 1)).toEqual({ trigger: '/', query: '', startIndex: 0 });
    });

    it('detects a slash with a query at the start of the input', () => {
      expect(detectTrigger('/help', 5)).toEqual({ trigger: '/', query: 'help', startIndex: 0 });
    });

    it('detects a slash immediately after a whitespace', () => {
      expect(detectTrigger('run /help', 9)).toEqual({
        trigger: '/',
        query: 'help',
        startIndex: 4,
      });
    });

    it('detects a slash after a newline', () => {
      expect(detectTrigger('line1\n/help', 11)).toEqual({
        trigger: '/',
        query: 'help',
        startIndex: 6,
      });
    });

    it('detects a slash after a tab', () => {
      expect(detectTrigger('a\t/help', 7)).toEqual({
        trigger: '/',
        query: 'help',
        startIndex: 2,
      });
    });

    it('does not trigger for a slash inside a word', () => {
      expect(detectTrigger('a/b', 3)).toBeNull();
      expect(detectTrigger('foo/bar/baz', 11)).toBeNull();
    });

    it('does not trigger for a slash inside a URL', () => {
      expect(detectTrigger('https://example.com', 19)).toBeNull();
      expect(detectTrigger('http://a.io/x', 13)).toBeNull();
    });

    it('returns null when the slash query contains whitespace (arguments phase)', () => {
      expect(detectTrigger('/help me', 8)).toBeNull();
      expect(detectTrigger('/goal ', 6)).toBeNull();
    });
  });

  describe('at-mention trigger', () => {
    it('detects an at-sign typed at the very start of the input', () => {
      expect(detectTrigger('@', 1)).toEqual({ trigger: '@', query: '', startIndex: 0 });
    });

    it('detects an at-sign with a query at the start of the input', () => {
      expect(detectTrigger('@src', 4)).toEqual({ trigger: '@', query: 'src', startIndex: 0 });
    });

    it('detects an at-sign immediately after a whitespace', () => {
      expect(detectTrigger('hey @src', 8)).toEqual({
        trigger: '@',
        query: 'src',
        startIndex: 4,
      });
    });

    it('does not trigger for an at-sign inside a word (email address)', () => {
      expect(detectTrigger('user@example.com', 16)).toBeNull();
    });

    it('returns null when the at-query contains whitespace', () => {
      expect(detectTrigger('@src file', 8)).toBeNull();
      expect(detectTrigger('look @src/main.ts now', 19)).toBeNull();
    });

    it('supports non-latin queries', () => {
      expect(detectTrigger('@文件', 3)).toEqual({
        trigger: '@',
        query: '文件',
        startIndex: 0,
      });
    });
  });

  describe('edge cases', () => {
    it('returns null for empty input or a cursor at position zero', () => {
      expect(detectTrigger('', 0)).toBeNull();
      expect(detectTrigger('/help', 0)).toBeNull();
      expect(detectTrigger('@file', 0)).toBeNull();
    });

    it('clamps an out-of-range cursor position', () => {
      expect(detectTrigger('/help', 999)).toEqual({
        trigger: '/',
        query: 'help',
        startIndex: 0,
      });
      expect(detectTrigger('/help', -10)).toBeNull();
    });

    it('ignores text after the cursor', () => {
      expect(detectTrigger('hello /x world', 8)).toEqual({
        trigger: '/',
        query: 'x',
        startIndex: 6,
      });
    });

    it('uses the text before the cursor when the cursor sits inside a token', () => {
      expect(detectTrigger('/cmd', 2)).toEqual({ trigger: '/', query: 'c', startIndex: 0 });
    });

    it('prefers the nearest valid trigger character', () => {
      expect(detectTrigger('/cmd @file', 10)).toEqual({
        trigger: '@',
        query: 'file',
        startIndex: 5,
      });
      expect(detectTrigger('@a @b', 5)).toEqual({ trigger: '@', query: 'b', startIndex: 3 });
    });

    it('skips trigger characters that sit inside a word', () => {
      expect(detectTrigger('@a/b', 4)).toEqual({ trigger: '@', query: 'a/b', startIndex: 0 });
    });

    it('returns null when the only trigger character is invalid', () => {
      expect(detectTrigger('a@b', 3)).toBeNull();
      expect(detectTrigger('x/y', 3)).toBeNull();
    });

    it('keeps working with multi-byte characters', () => {
      expect(detectTrigger('提交 @文件', 6)).toEqual({
        trigger: '@',
        query: '文件',
        startIndex: 3,
      });
    });
  });
});

describe('replaceTriggerToken', () => {
  it('replaces the trigger token and moves the cursor behind the replacement', () => {
    expect(replaceTriggerToken('/hel', 0, 4, '/help ')).toEqual({
      nextText: '/help ',
      nextCursorPos: 6,
    });
  });

  it('replaces a trigger token located in the middle of the text', () => {
    expect(replaceTriggerToken('hey @src tail', 4, 8, '@src/main.ts')).toEqual({
      nextText: 'hey @src/main.ts tail',
      nextCursorPos: 16,
    });
  });

  it('keeps the text that follows the cursor untouched', () => {
    expect(replaceTriggerToken('/hel world', 0, 4, '/help')).toEqual({
      nextText: '/help world',
      nextCursorPos: 5,
    });
  });

  it('removes the token when the replacement is empty', () => {
    expect(replaceTriggerToken('/hel world', 0, 4, '')).toEqual({
      nextText: ' world',
      nextCursorPos: 0,
    });
  });

  it('clamps invalid indices', () => {
    expect(replaceTriggerToken('abc', -5, 100, 'X')).toEqual({
      nextText: 'X',
      nextCursorPos: 1,
    });
    expect(replaceTriggerToken('abc', 2, 1, 'X')).toEqual({
      nextText: 'abXc',
      nextCursorPos: 3,
    });
  });

  it('measures the cursor position in UTF-16 code units', () => {
    const result = replaceTriggerToken('提交 @文件 结尾', 3, 6, '@/文件.ts');
    expect(result.nextText).toBe('提交 @/文件.ts 结尾');
    expect(result.nextCursorPos).toBe(10);
  });

  it('works together with detectTrigger', () => {
    const text = 'run /hel';
    const detected = detectTrigger(text, text.length);
    expect(detected).not.toBeNull();
    const result = replaceTriggerToken(
      text,
      detected!.startIndex,
      text.length,
      '/help ',
    );
    expect(result.nextText).toBe('run /help ');
    expect(result.nextCursorPos).toBe(10);
  });
});

describe('filterCommands', () => {
  const commands = [
    { name: 'commit', description: '提交代码到仓库' },
    { name: 'commit-message', description: 'Generate a commit message' },
    { name: 'review', description: 'Review the current changes' },
    { name: 'deploy', description: '部署到生产环境' },
    { name: 'help', description: 'Show help and usage' },
  ];

  it('returns every command for an empty query', () => {
    expect(filterCommands(commands, '')).toEqual(commands);
  });

  it('returns every command for a whitespace-only query', () => {
    expect(filterCommands(commands, '   ')).toEqual(commands);
  });

  it('does not mutate or alias the input array', () => {
    const source = [...commands];
    const result = filterCommands(source, '');
    expect(result).not.toBe(source);
    expect(source).toEqual(commands);

    const filtered = filterCommands(source, 'commit');
    expect(source).toHaveLength(commands.length);
    expect(filtered).not.toBe(source);
  });

  it('matches the command name case-insensitively', () => {
    expect(filterCommands(commands, 'COMMIT').map((c) => c.name)).toEqual([
      'commit',
      'commit-message',
    ]);
    expect(filterCommands(commands, 'Mit').map((c) => c.name)).toEqual([
      'commit',
      'commit-message',
    ]);
  });

  it('matches a substring of the command name', () => {
    expect(filterCommands(commands, 'ploy').map((c) => c.name)).toEqual(['deploy']);
    expect(filterCommands(commands, 'view').map((c) => c.name)).toEqual(['review']);
  });

  it('matches an English description', () => {
    expect(filterCommands(commands, 'usage').map((c) => c.name)).toEqual(['help']);
    expect(filterCommands(commands, 'current').map((c) => c.name)).toEqual(['review']);
  });

  it('matches a Chinese description', () => {
    expect(filterCommands(commands, '提交').map((c) => c.name)).toEqual(['commit']);
    expect(filterCommands(commands, '代码').map((c) => c.name)).toEqual(['commit']);
    expect(filterCommands(commands, '生产').map((c) => c.name)).toEqual(['deploy']);
  });

  it('returns an empty array when nothing matches', () => {
    expect(filterCommands(commands, 'zzzz')).toEqual([]);
    expect(filterCommands(commands, '不存在的命令')).toEqual([]);
  });

  it('trims the query before matching', () => {
    expect(filterCommands(commands, '  commit  ').map((c) => c.name)).toEqual([
      'commit',
      'commit-message',
    ]);
  });

  it('ranks name-prefix matches before other matches', () => {
    const list = [
      { name: 'scoot', description: 'repeat a string' },
      { name: 'copy', description: 'copy a file' },
      { name: 'alpha', description: 'co' },
    ];
    expect(filterCommands(list, 'co').map((c) => c.name)).toEqual(['copy', 'scoot', 'alpha']);
  });

  it('ranks name matches before description-only matches', () => {
    const list = [
      { name: 'alpha', description: 'extra information' },
      { name: 'box', description: 'nothing here' },
    ];
    expect(filterCommands(list, 'x').map((c) => c.name)).toEqual(['box', 'alpha']);
  });

  it('keeps the original relative order within the same rank', () => {
    const list = [
      { name: 'alpha-one', description: '' },
      { name: 'alpha-two', description: '' },
      { name: 'alpha-three', description: '' },
    ];
    expect(filterCommands(list, 'alpha').map((c) => c.name)).toEqual([
      'alpha-one',
      'alpha-two',
      'alpha-three',
    ]);
  });

  it('handles an empty command list', () => {
    expect(filterCommands([], 'anything')).toEqual([]);
  });

  it('tolerates missing descriptions', () => {
    const list = [{ name: 'commit' } as { name: string; description: string }];
    expect(filterCommands(list, 'commit')).toEqual(list);
    expect(filterCommands(list, 'missing')).toEqual([]);
  });
});

describe('isImeComposingEvent', () => {
  it('returns true while the composer reports an active composition', () => {
    expect(isImeComposingEvent(true)).toBe(true);
    expect(isImeComposingEvent(true, false, 13)).toBe(true);
  });

  it('returns true when the native event reports an active composition', () => {
    expect(isImeComposingEvent(false, true)).toBe(true);
    expect(isImeComposingEvent(false, true, 13)).toBe(true);
  });

  it('returns true for the IME composition key code', () => {
    expect(isImeComposingEvent(false, false, IME_COMPOSITION_KEY_CODE)).toBe(true);
    expect(isImeComposingEvent(false, false, 229)).toBe(true);
  });

  it('returns false for ordinary key presses', () => {
    expect(isImeComposingEvent(false)).toBe(false);
    expect(isImeComposingEvent(false, false, 13)).toBe(false);
    expect(isImeComposingEvent(false, false, 65)).toBe(false);
    expect(isImeComposingEvent(false, undefined, undefined)).toBe(false);
    expect(isImeComposingEvent(false, false)).toBe(false);
  });
});

describe('composerControls', () => {
  it('shows the plain send button while the session is idle', () => {
    expect(composerControls('idle')).toEqual({
      showSend: true,
      showStop: false,
      showQueue: false,
      showInterrupt: false,
      inputDisabled: false,
    });
  });

  it('shows stop, queue and interrupt while the agent is running', () => {
    expect(composerControls('running')).toEqual({
      showSend: false,
      showStop: true,
      showQueue: true,
      showInterrupt: true,
      inputDisabled: false,
    });
  });

  it('keeps queue and interrupt reachable while an approval is pending', () => {
    expect(composerControls('awaiting_permission')).toEqual({
      showSend: false,
      showStop: true,
      showQueue: true,
      showInterrupt: true,
      inputDisabled: false,
    });
  });

  it('shows queue and interrupt but no stop in the error state', () => {
    expect(composerControls('error')).toEqual({
      showSend: false,
      showStop: false,
      showQueue: true,
      showInterrupt: true,
      inputDisabled: false,
    });
  });
});

describe('resolveEnterSendMode', () => {
  it('sends the draft immediately while the session is idle', () => {
    expect(resolveEnterSendMode('idle', true)).toBe('now');
  });

  it('queues the draft while the agent is running', () => {
    expect(resolveEnterSendMode('running', true)).toBe('queue');
  });

  it('queues the draft while an approval is pending', () => {
    expect(resolveEnterSendMode('awaiting_permission', true)).toBe('queue');
  });

  it('queues the draft in the error state', () => {
    expect(resolveEnterSendMode('error', true)).toBe('queue');
  });

  it('does nothing when there is no draft', () => {
    expect(resolveEnterSendMode('idle', false)).toBeNull();
    expect(resolveEnterSendMode('running', false)).toBeNull();
    expect(resolveEnterSendMode('awaiting_permission', false)).toBeNull();
    expect(resolveEnterSendMode('error', false)).toBeNull();
  });
});

describe('contextLevel', () => {
  it('stays quiet while the context is small', () => {
    expect(contextLevel(undefined)).toBe('ok');
    expect(contextLevel(0)).toBe('ok');
    expect(contextLevel(42_000)).toBe('ok');
    expect(contextLevel(119_999)).toBe('ok');
  });

  it('warns from 120k tokens on', () => {
    expect(contextLevel(120_000)).toBe('warn');
    expect(contextLevel(179_999)).toBe('warn');
  });

  it('turns critical from 180k tokens on', () => {
    expect(contextLevel(180_000)).toBe('critical');
    expect(contextLevel(900_000)).toBe('critical');
  });
});

describe('isComposerSendShortcut', () => {
  it('treats plain Enter and Shift+Enter as newline (not send)', () => {
    expect(
      isComposerSendShortcut({ key: 'Enter', ctrlKey: false, metaKey: false, shiftKey: false }),
    ).toBe(false);
    expect(
      isComposerSendShortcut({ key: 'Enter', ctrlKey: false, metaKey: false, shiftKey: true }),
    ).toBe(false);
  });

  it('sends on Ctrl+Enter or Command(Meta)+Enter', () => {
    expect(
      isComposerSendShortcut({ key: 'Enter', ctrlKey: true, metaKey: false, shiftKey: false }),
    ).toBe(true);
    expect(
      isComposerSendShortcut({ key: 'Enter', ctrlKey: false, metaKey: true, shiftKey: false }),
    ).toBe(true);
  });

  it('ignores Enter with Shift or Alt alongside Ctrl/Command', () => {
    expect(
      isComposerSendShortcut({ key: 'Enter', ctrlKey: true, metaKey: false, shiftKey: true }),
    ).toBe(false);
    expect(
      isComposerSendShortcut({
        key: 'Enter',
        ctrlKey: false,
        metaKey: true,
        shiftKey: false,
        altKey: true,
      }),
    ).toBe(false);
  });
});
