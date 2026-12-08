import type { MessageBlock } from '@agy-acp/shared';

export type ActivityBlock = Extract<MessageBlock, { type: 'thought' | 'tool_call' }>;

export interface ActivityGroupItem {
  kind: 'activity';
  blocks: ActivityBlock[];
}

export interface TextItem {
  kind: 'text';
  block: Extract<MessageBlock, { type: 'text' }>;
}

export interface UnknownItem {
  kind: 'unknown';
  block: Extract<MessageBlock, { type: 'unknown_event' }>;
}

export interface CompactionItem {
  kind: 'compaction';
  block: Extract<MessageBlock, { type: 'compaction' }>;
}

export interface NoticeItem {
  kind: 'notice';
  block: Extract<MessageBlock, { type: 'notice' }>;
}

export interface ImageItem {
  kind: 'image';
  block: Extract<MessageBlock, { type: 'image' }>;
}

export type RenderItem =
  | ActivityGroupItem
  | TextItem
  | ImageItem
  | UnknownItem
  | CompactionItem
  | NoticeItem;

/**
 * Groups consecutive thinking / tool-call blocks into a single activity group so
 * a turn renders as one collapsible row instead of a stack of pills.
 */
export function groupMessageBlocks(blocks: MessageBlock[]): RenderItem[] {
  const items: RenderItem[] = [];
  let current: ActivityBlock[] = [];

  const flush = () => {
    if (current.length > 0) {
      items.push({ kind: 'activity', blocks: current });
      current = [];
    }
  };

  for (const block of blocks) {
    if (block.type === 'thought' || block.type === 'tool_call') {
      current.push(block);
      continue;
    }
    flush();
    if (block.type === 'text') {
      items.push({ kind: 'text', block });
    } else if (block.type === 'image') {
      items.push({ kind: 'image', block });
    } else if (block.type === 'compaction') {
      items.push({ kind: 'compaction', block });
    } else if (block.type === 'notice') {
      items.push({ kind: 'notice', block });
    } else {
      items.push({ kind: 'unknown', block });
    }
  }
  flush();
  return items;
}

/** True while any tool call in the group is still running. */
export function isActivityRunning(blocks: ActivityBlock[]): boolean {
  return blocks.some(
    (block) =>
      block.type === 'tool_call' &&
      (block.status === 'pending' ||
        block.status === 'in_progress' ||
        block.status === 'running'),
  );
}

export interface ActivitySummary {
  thoughts: number;
  tools: number;
}

/**
 * Counts the thinking blocks and tool calls in a group so the view can build a
 * localized label, e.g. `思考 · 3 个工具调用`.
 */
export function describeActivity(blocks: ActivityBlock[]): ActivitySummary {
  const thoughts = blocks.filter((block) => block.type === 'thought').length;
  return { thoughts, tools: blocks.length - thoughts };
}
