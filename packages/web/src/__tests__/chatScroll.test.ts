import { describe, expect, it } from 'vitest';
import { shouldFocusNewContent } from '../components/chat/chatScroll';
import type { ChatMessage } from '@agy-acp/shared';

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'm1',
    role: 'assistant',
    timestamp: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('shouldFocusNewContent', () => {
  it('pulls the reader to a message they just sent', () => {
    expect(
      shouldFocusNewContent({
        latestMessage: message({ id: 'u2', role: 'user' }),
        previousLatestId: 'a1',
        atBottom: false,
      }),
    ).toBe(true);
  });

  it('pulls the reader to their own message even from deep in the history', () => {
    expect(
      shouldFocusNewContent({
        latestMessage: message({ id: 'u9', role: 'user' }),
        previousLatestId: 'a8',
        atBottom: false,
      }),
    ).toBe(true);
  });

  it('follows an assistant reply while the reader is at the bottom', () => {
    expect(
      shouldFocusNewContent({
        latestMessage: message({ id: 'a2', role: 'assistant' }),
        previousLatestId: 'u1',
        atBottom: true,
      }),
    ).toBe(true);
  });

  it('leaves a reader who scrolled up alone when an assistant reply arrives', () => {
    expect(
      shouldFocusNewContent({
        latestMessage: message({ id: 'a2', role: 'assistant' }),
        previousLatestId: 'u1',
        atBottom: false,
      }),
    ).toBe(false);
  });

  it('ignores the same message again while it grows during streaming', () => {
    expect(
      shouldFocusNewContent({
        latestMessage: message({ id: 'a2', role: 'assistant' }),
        previousLatestId: 'a2',
        atBottom: true,
      }),
    ).toBe(false);
  });

  it('ignores an empty conversation', () => {
    expect(
      shouldFocusNewContent({
        latestMessage: undefined,
        previousLatestId: undefined,
        atBottom: true,
      }),
    ).toBe(false);
  });
});
