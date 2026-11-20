import { describe, expect, it } from 'vitest';
import type { MessageBlock } from '@agy-acp/shared';
import {
  describeActivity,
  groupMessageBlocks,
  isActivityRunning,
  type ActivityBlock,
} from '../components/chat/activityGroups';

const thought = (id: string): ActivityBlock => ({ id, type: 'thought', text: 'thinking...' });
const text = (id: string): MessageBlock => ({ id, type: 'text', text: 'answer' });
const tool = (id: string, status = 'completed'): ActivityBlock => ({
  id,
  type: 'tool_call',
  toolCallId: id,
  title: `tool ${id}`,
  status,
});

describe('groupMessageBlocks', () => {
  it('merges consecutive thinking and tool blocks into one activity group', () => {
    const items = groupMessageBlocks([thought('t1'), tool('x1'), tool('x2'), text('a1')]);
    expect(items).toHaveLength(2);
    expect(items[0]!.kind).toBe('activity');
    expect(items[0]!.kind === 'activity' && items[0]!.blocks).toHaveLength(3);
    expect(items[1]!.kind).toBe('text');
  });

  it('starts a new group after a text block', () => {
    const items = groupMessageBlocks([thought('t1'), text('a1'), thought('t2')]);
    expect(items.map((item) => item.kind)).toEqual(['activity', 'text', 'activity']);
  });

  it('keeps unknown events separate', () => {
    const items = groupMessageBlocks([
      { id: 'u1', type: 'unknown_event', rawType: 'future_event', payload: {} },
      tool('x1'),
    ]);
    expect(items.map((item) => item.kind)).toEqual(['unknown', 'activity']);
  });

  it('returns an empty list for an empty message', () => {
    expect(groupMessageBlocks([])).toEqual([]);
  });
});

describe('isActivityRunning', () => {
  it('detects pending and running tool calls', () => {
    expect(isActivityRunning([tool('x1', 'pending')])).toBe(true);
    expect(isActivityRunning([tool('x1', 'in_progress')])).toBe(true);
    expect(isActivityRunning([tool('x1', 'completed')])).toBe(false);
    expect(isActivityRunning([thought('t1')])).toBe(false);
  });
});

describe('describeActivity', () => {
  it('counts thinking blocks and tool calls', () => {
    expect(describeActivity([thought('t1'), tool('x1'), tool('x2')])).toEqual({
      thoughts: 1,
      tools: 2,
    });
    expect(describeActivity([thought('t1')])).toEqual({ thoughts: 1, tools: 0 });
    expect(describeActivity([tool('x1')])).toEqual({ thoughts: 0, tools: 1 });
  });
});
