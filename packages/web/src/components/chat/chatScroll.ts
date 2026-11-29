import type { ChatMessage } from '@agy-acp/shared';

/**
 * Whether a newly arrived message should pull the reader to the newest turn.
 *
 * The user's own message is the one case that overrides where they were
 * scrolled: they asked for this, so the view goes to it. An assistant reply
 * only pulls the view when the reader is already at the bottom — yanking
 * someone who is reading history would take the page out from under them.
 */
export function shouldFocusNewContent(options: {
  /** The newest message of the session, if any. */
  latestMessage: ChatMessage | undefined;
  /** The id that was newest before this update. */
  previousLatestId: string | undefined;
  /** True when the reader is scrolled to the bottom of the conversation. */
  atBottom: boolean;
}): boolean {
  const { latestMessage, previousLatestId, atBottom } = options;
  if (!latestMessage) return false;
  if (latestMessage.id === previousLatestId) return false;

  if (latestMessage.role === 'user') return true;
  return atBottom;
}
