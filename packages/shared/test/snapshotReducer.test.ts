import { describe, expect, it } from 'vitest';
import { applyDomainEventToSnapshot, createEmptySnapshot, type DomainEvent } from '../src';

function reduce(events: DomainEvent[]) {
  let snap = createEmptySnapshot({ sessionId: 's1', workspaceId: null, cwd: '/tmp' });
  for (const event of events) snap = applyDomainEventToSnapshot(snap, event, '2026-01-01T00:00:00Z');
  return snap;
}

describe('applyDomainEventToSnapshot model_used', () => {
  it('attaches the model id to the active assistant message', () => {
    const snap = reduce([
      { type: 'user_message', messageId: 'u1', text: 'hi', timestamp: '2026-01-01T00:00:00Z' },
      { type: 'status_changed', status: 'running' },
      { type: 'model_used', modelId: 'gemini-4-hydrogen' },
      { type: 'text_delta', delta: 'hello' },
      { type: 'turn_completed', stopReason: 'end_turn' },
    ]);
    const assistant = snap.messages.find((m) => m.role === 'assistant');
    expect(assistant?.modelId).toBe('gemini-4-hydrogen');
  });

  it('keeps each turn’s model separate', () => {
    const snap = reduce([
      { type: 'user_message', messageId: 'u1', text: 'a', timestamp: '2026-01-01T00:00:00Z' },
      { type: 'model_used', modelId: 'm-one' },
      { type: 'text_delta', delta: 'first' },
      { type: 'turn_completed' },
      { type: 'user_message', messageId: 'u2', text: 'b', timestamp: '2026-01-01T00:01:00Z' },
      { type: 'model_used', modelId: 'm-two' },
      { type: 'text_delta', delta: 'second' },
    ]);
    const assistants = snap.messages.filter((m) => m.role === 'assistant');
    expect(assistants.map((m) => m.modelId)).toEqual(['m-one', 'm-two']);
  });
});

describe('applyDomainEventToSnapshot queue_updated', () => {
  it('starts with an empty queue', () => {
    const snap = createEmptySnapshot({ sessionId: 's1', workspaceId: null, cwd: '/tmp' });
    expect(snap.queuedPrompts).toEqual([]);
  });

  it('stores the queued prompts', () => {
    const snap = reduce([
      {
        type: 'queue_updated',
        prompts: [
          { messageId: 'q1', text: '顺便提一下 ORANGE', enqueuedAt: '2026-01-01T00:00:00Z' },
        ],
      },
    ]);
    expect(snap.queuedPrompts).toHaveLength(1);
    expect(snap.queuedPrompts[0]?.messageId).toBe('q1');
    expect(snap.queuedPrompts[0]?.text).toBe('顺便提一下 ORANGE');
  });

  it('replaces the queue on every update', () => {
    const snap = reduce([
      { type: 'queue_updated', prompts: [{ messageId: 'q1', text: 'a', enqueuedAt: 'x' }] },
      { type: 'queue_updated', prompts: [] },
    ]);
    expect(snap.queuedPrompts).toEqual([]);
  });
});

describe('applyDomainEventToSnapshot turn_completed', () => {
  it('goes idle when nothing is queued behind the finished turn', () => {
    const snap = reduce([
      { type: 'user_message', messageId: 'u1', text: 'a', timestamp: '2026-01-01T00:00:00Z' },
      { type: 'turn_completed', stopReason: 'end_turn' },
    ]);
    expect(snap.status).toBe('idle');
  });

  it('stays running while a queued prompt is waiting for its turn', () => {
    const snap = reduce([
      { type: 'user_message', messageId: 'u1', text: 'a', timestamp: '2026-01-01T00:00:00Z' },
      {
        type: 'queue_updated',
        prompts: [{ messageId: 'q1', text: 'b', enqueuedAt: '2026-01-01T00:00:00Z' }],
      },
      { type: 'turn_completed', stopReason: 'end_turn' },
    ]);
    // The queued prompt is dispatched right after this turn, so the session
    // must not flash "idle" in between.
    expect(snap.status).toBe('running');
  });
});
