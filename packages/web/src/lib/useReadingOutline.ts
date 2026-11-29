import { useCallback, useEffect, useRef } from 'react';
import type { ChatMessage } from '@agy-acp/shared';
import { useOutlineStore, type OutlineTurn } from '../stores/outlineStore';

/** How far below the top of the viewport a heading counts as "current". */
const ACTIVE_PROBE_OFFSET = 120;
/** Prefix of the DOM id of a turn in the conversation. */
const TURN_ID_PREFIX = 'outline-turn-';

/** Delay before the outline is re-extracted while the agent is streaming. */
const EXTRACT_DEBOUNCE_MS = 250;

export interface ReadingOutlineOptions {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** Every message of the session (the rendered window is a tail slice). */
  messages: ChatMessage[];
  /** Renders the window that contains this message index. */
  onEnsureMessage: (index: number) => void;
}

/** First line of a text blob, trimmed and clipped. */
function firstLine(text: string | undefined, limit = 80): string {
  if (!text) return '';
  const line = text.trim().split('\n').find((l) => l.trim().length > 0) ?? '';
  const clean = line.trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

/**
 * Builds the reading outline from the rendered DOM and keeps track of what
 * the reader is currently looking at.
 *
 * Headings are read from the live `h1`–`h3` elements, never from the markdown
 * source: a `#` inside a fenced code block is not a heading in the DOM, so it
 * cannot be mistaken for one. The id is derived from the message id and the
 * index of the heading inside that message (`{messageId}-h{n}`), so two replies
 * that both contain a "Risks" heading never collide.
 */
export function useReadingOutline({
  scrollRef,
  messages,
  onEnsureMessage,
}: ReadingOutlineOptions) {
  const setTurns = useOutlineStore((s) => s.setTurns);
  const setActive = useOutlineStore((s) => s.setActive);
  const clearJump = useOutlineStore((s) => s.clearJump);
  const jump = useOutlineStore((s) => s.jump);

  const turnsRef = useRef<OutlineTurn[]>([]);
  /** The turns that are currently rendered, in document order. */
  const renderedTurnsRef = useRef<OutlineTurn[]>([]);
  const frameRef = useRef<number | null>(null);
  const extractTimerRef = useRef<number | null>(null);
  const pendingJumpRef = useRef<string | null>(null);
  const ensureMessageRef = useRef(onEnsureMessage);
  ensureMessageRef.current = onEnsureMessage;
  const updateActiveRef = useRef<() => void>(() => {});

  const labelFor = useCallback(
    (msg: ChatMessage): string => {
      if (msg.role === 'user') return firstLine(msg.text);
      const text = (msg.blocks ?? [])
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      return firstLine(text);
    },
    [],
  );

  /** Scrolls to a heading and flashes it so the eye finds it. */
  const scrollToElement = useCallback((element: HTMLElement) => {
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    element.classList.add('outline-flash');
    window.setTimeout(() => element.classList.remove('outline-flash'), 1000);
  }, []);

  /** Reads the rendered headings and republishes the outline. */
  const extract = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const base = el.getBoundingClientRect().top - el.scrollTop;
    const labels = new Map(messages.map((msg) => [msg.id, labelFor(msg)]));
    const rendered = new Map<string, OutlineTurn>();

    el.querySelectorAll<HTMLElement>('[data-outline-msg]').forEach((node) => {
      const id = node.dataset.outlineMsg;
      if (!id) return;
      const role = node.dataset.outlineRole === 'user' ? 'user' : 'assistant';
      const headings = Array.from(node.querySelectorAll<HTMLElement>('h1, h2, h3')).map(
        (heading, index) => {
          const headingId = `${id}-h${index}`;
          if (heading.id !== headingId) heading.id = headingId;
          return {
            id: headingId,
            level: Number(heading.tagName.slice(1)) || 1,
            text: (heading.textContent ?? '').trim(),
            top: heading.getBoundingClientRect().top - base,
          };
        },
      );
      const domLabel = firstLine(
        headings[0]?.text || node.textContent || '',
      );
      rendered.set(id, {
        id,
        role,
        label: labels.get(id) || domLabel,
        top: node.getBoundingClientRect().top - base,
        headings,
      });
    });

    // The turn axis covers the whole conversation, not only the window that
    // happens to be rendered: older turns carry their label but no headings
    // until they are pulled into the window.
    const turns: OutlineTurn[] = messages.map((msg) => {
      const known = rendered.get(msg.id);
      if (known) return known;
      return {
        id: msg.id,
        role: msg.role === 'user' ? 'user' : 'assistant',
        label: labelFor(msg),
        top: Number.POSITIVE_INFINITY,
        headings: [],
      };
    });

    renderedTurnsRef.current = [...rendered.values()];
    turnsRef.current = turns;
    setTurns(turns);
    updateActiveRef.current();

    // A jump that was waiting for the message to be rendered can go out now.
    if (pendingJumpRef.current) {
      const target = pendingJumpRef.current;
      const element = document.getElementById(target);
      if (element) {
        pendingJumpRef.current = null;
        scrollToElement(element);
        // The jump has been served; do not let it fire again on the next
        // message.
        clearJump();
      }
    }
  }, [labelFor, messages, scrollRef, setTurns, clearJump]);

  const scheduleExtract = useCallback(
    (delay = EXTRACT_DEBOUNCE_MS) => {
      if (extractTimerRef.current !== null) window.clearTimeout(extractTimerRef.current);
      extractTimerRef.current = window.setTimeout(() => {
        extractTimerRef.current = null;
        extract();
      }, delay);
    },
    [extract],
  );

  /** Marks the last heading above the probe line as the current one. */
  const updateActive = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const probe = el.scrollTop + ACTIVE_PROBE_OFFSET;
    const turns = renderedTurnsRef.current;
    let activeTurn: OutlineTurn | null = null;
    let activeHeadingId: string | null = null;
    for (const turn of turns) {
      if (turn.top > probe) break;
      activeTurn = turn;
      for (const heading of turn.headings) {
        if (heading.top > probe) break;
        activeHeadingId = heading.id;
      }
    }
    setActive(activeTurn?.id ?? null, activeHeadingId);
  }, [scrollRef, setActive]);

  updateActiveRef.current = updateActive;

  const handleScroll = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      updateActive();
    });
  }, [updateActive]);

  // Re-extract whenever the rendered window changes.
  useEffect(() => {
    scheduleExtract(0);
  }, [messages, scheduleExtract]);

  // Streaming rewrites the DOM without changing the message list.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => scheduleExtract());
    observer.observe(el, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [scheduleExtract, scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.addEventListener('scroll', handleScroll, { passive: true });
    const handleResize = () => scheduleExtract();
    window.addEventListener('resize', handleResize);
    return () => {
      el.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
    };
  }, [handleScroll, scheduleExtract, scrollRef]);

  useEffect(
    () => () => {
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
      if (extractTimerRef.current !== null) window.clearTimeout(extractTimerRef.current);
    },
    [],
  );

  // Jump requests come from the outline tree, the minimap and the breadcrumb.
  useEffect(() => {
    if (!jump) return;
    const target = jump.targetId;
    const element = document.getElementById(target);
    if (element) {
      scrollToElement(element);
      // The jump has been served. Clearing it stops the stream from scrolling
      // back to this target every time a new message arrives.
      pendingJumpRef.current = null;
      clearJump();
      return;
    }
    // The message is not rendered yet: open the window that contains it and
    // try again once the DOM catches up.
    const messageId = target.startsWith(TURN_ID_PREFIX)
      ? target.slice(TURN_ID_PREFIX.length)
      : target.replace(/-h\d+$/, '');
    const index = messages.findIndex((msg) => msg.id === messageId);
    if (index < 0) return;
    pendingJumpRef.current = target;
    ensureMessageRef.current(index);
  }, [jump, messages, scrollToElement, clearJump]);

  return { extract, scheduleExtract };
}
