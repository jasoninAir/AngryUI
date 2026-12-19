/**
 * 纯函数工具集：聊天输入框（Composer）的补全触发检测、触发词替换、命令过滤与 IME 兼容判定。
 *
 * 这些函数不依赖任何 DOM / React 状态，便于在单元测试中完整覆盖。
 */

import type { SessionStatus } from '@agy-acp/shared';
import { CONTEXT_CRITICAL_TOKENS, CONTEXT_WARN_TOKENS } from '@agy-acp/shared';

/** 触发补全的字符类型。 */
export type ComposerTrigger = '/' | '@';

/** `detectTrigger` 的返回值描述。 */
export interface DetectedTrigger {
  /** 触发字符。 */
  trigger: ComposerTrigger;
  /** 触发字符之后、到光标位置为止的查询串。 */
  query: string;
  /** 触发字符在原始文本中的下标（UTF-16 索引）。 */
  startIndex: number;
}

/** `replaceTriggerToken` 的返回值描述。 */
export interface ReplaceTriggerTokenResult {
  /** 替换后的完整文本。 */
  nextText: string;
  /** 替换后的光标位置（UTF-16 索引）。 */
  nextCursorPos: number;
}

/** 参与过滤的命令最小结构约束。 */
export interface CommandLike {
  name: string;
  description: string;
}

const WHITESPACE_RE = /\s/;

/** IME / 输入法组合输入期间浏览器回报的 keyCode。 */
export const IME_COMPOSITION_KEY_CODE = 229;

function isWhitespace(ch: string): boolean {
  return WHITESPACE_RE.test(ch);
}

function containsWhitespace(value: string): boolean {
  return WHITESPACE_RE.test(value);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * 检测光标处是否处于补全触发状态。
 *
 * 规则：
 * - 触发字符只可能是 `/`（斜杠命令）或 `@`（文件引用）。
 * - 触发字符必须位于输入起始位置，或紧跟在空白字符（空格 / 制表符 / 换行）之后，
 *   因此 `a/b`、`user@example.com` 这类词内部的字符不会触发补全。
 * - `/` 和 `@` 的查询串中均不允许出现空白字符（斜杠命令名本身不含空格，键入空格即进入命令参数阶段，应关闭补全菜单）。
 * - 若光标位置之后还有文本，则该部分不参与判断（只关心光标之前的内容）。
 * - 从光标向前回溯，命中最近的一个合法触发字符；位置不合法的字符（如 URL 中的 `/`）会被跳过。
 *
 * @param text 输入框当前完整文本
 * @param cursorPos 光标位置（UTF-16 索引，超出范围会被裁剪）
 * @returns 命中时返回触发信息，否则返回 `null`
 */
export function detectTrigger(text: string, cursorPos: number): DetectedTrigger | null {
  if (typeof text !== 'string' || text.length === 0) return null;

  const pos = clamp(Math.trunc(cursorPos), 0, text.length);
  if (pos <= 0) return null;

  const before = text.slice(0, pos);

  for (let i = before.length - 1; i >= 0; i -= 1) {
    const ch = before[i];
    if (ch !== '/' && ch !== '@') continue;

    // 触发字符必须位于输入起始处或紧跟空白字符之后。
    const prevChar = i === 0 ? '' : before[i - 1] ?? '';
    if (i > 0 && !isWhitespace(prevChar)) {
      // 词内部的字符（例如 `https://` 中的 `/`）不是触发点，继续向前回溯。
      continue;
    }

    const query = before.slice(i + 1);

    if (containsWhitespace(query)) return null;
    return { trigger: ch, query, startIndex: i };
  }

  return null;
}

/**
 * 用 `replacement` 替换 `[startIndex, cursorPos)` 区间的触发词。
 *
 * 替换后光标停在替换文本的末尾，文本中光标之后的内容保持不变。
 * 非法下标会被裁剪到合法范围内。
 */
export function replaceTriggerToken(
  text: string,
  startIndex: number,
  cursorPos: number,
  replacement: string,
): ReplaceTriggerTokenResult {
  const source = typeof text === 'string' ? text : '';
  const start = clamp(Math.trunc(startIndex), 0, source.length);
  const end = clamp(Math.trunc(cursorPos), start, source.length);
  const inserted = typeof replacement === 'string' ? replacement : '';

  const nextText = `${source.slice(0, start)}${inserted}${source.slice(end)}`;
  const nextCursorPos = start + inserted.length;

  return { nextText, nextCursorPos };
}

/**
 * 按查询串过滤命令列表。
 *
 * - 大小写不敏感的子串匹配，同时匹配命令名与描述（中英文均可）。
 * - 排序优先级：命令名前缀匹配 > 命令名子串匹配 > 描述子串匹配。
 * - 同级之间保持传入的原始顺序（稳定排序）。
 * - 查询串为空时原样返回全部命令（返回新数组，不修改入参）。
 */
export function filterCommands<T extends CommandLike>(commands: T[], query: string): T[] {
  const list = Array.isArray(commands) ? commands : [];
  const needle = (typeof query === 'string' ? query : '').trim().toLowerCase();

  if (!needle) return list.slice();

  const scored: Array<{ command: T; score: number; index: number }> = [];

  list.forEach((command, index) => {
    const name = String(command?.name ?? '').toLowerCase();
    const description = String(command?.description ?? '').toLowerCase();

    let score: number;
    if (name.startsWith(needle)) score = 0;
    else if (name.includes(needle)) score = 1;
    else if (description.includes(needle)) score = 2;
    else return;

    scored.push({ command, score, index });
  });

  // `toSorted` keeps the scoring pass free of in-place mutation.
  return scored
    .toSorted((a, b) => (a.score === b.score ? a.index - b.index : a.score - b.score))
    .map((entry) => entry.command);
}

/**
 * 判断当前按键事件是否来自输入法组合输入（IME composition）。
 *
 * 组合输入期间按下回车不能触发发送，也不能提前确认 `/`、`@` 补全。
 * 三个信号任一命中即认为是组合输入：
 * - React 的 `isComposing` 状态；
 * - 原生事件的 `isComposing` 属性；
 * - `keyCode === 229`（部分浏览器在组合输入期间的固定值）。
 */
export function isImeComposingEvent(
  isComposingState: boolean,
  nativeIsComposing?: boolean,
  keyCode?: number,
): boolean {
  if (isComposingState === true) return true;
  if (nativeIsComposing === true) return true;
  if (keyCode === IME_COMPOSITION_KEY_CODE) return true;
  return false;
}

/** Composer 在某个会话状态下展示的控件。 */
export interface ComposerControls {
  /** 「发送」按钮（普通发送）。 */
  showSend: boolean;
  /** 「停止」按钮。 */
  showStop: boolean;
  /** 「排队发送」按钮。 */
  showQueue: boolean;
  /** 「打断并发送」按钮（主按钮）。 */
  showInterrupt: boolean;
  /** 输入框是否禁用。 */
  inputDisabled: boolean;
}

/**
 * 根据会话状态决定 Composer 展示哪些控件。
 *
 * - `idle`：只有「发送」。
 * - `running` / `awaiting_permission`：停止 + 排队发送 + 打断并发送。
 *   审批等待期间同样可以排队或打断（打断会连带取消待审批项），
 *   因此输入框保持可用，用户可以直接写下纠正内容。
 * - `error`：此时没有在飞的轮次，所以只有排队发送 + 打断并发送，没有「停止」。
 */
export function composerControls(status: SessionStatus): ComposerControls {
  if (status === 'running' || status === 'awaiting_permission') {
    return {
      showSend: false,
      showStop: true,
      showQueue: true,
      showInterrupt: true,
      inputDisabled: false,
    };
  }
  if (status === 'error') {
    return {
      showSend: false,
      showStop: false,
      showQueue: true,
      showInterrupt: true,
      inputDisabled: false,
    };
  }
  return {
    showSend: true,
    showStop: false,
    showQueue: false,
    showInterrupt: false,
    inputDisabled: false,
  };
}

/**
 * 回车键应该使用的发送模式。
 *
 * - 空闲会话：立即发送（`now`）。
 * - 忙碌会话（运行中 / 等待审批 / 异常）：排队发送（`queue`），否则回车键会
 *   静默失效，用户写下的纠正内容就丢了。
 * - 没有草稿：不发送，返回 `null`。
 */
export function resolveEnterSendMode(
  status: SessionStatus,
  hasDraft: boolean,
): 'now' | 'queue' | null {
  if (!hasDraft) return null;
  return composerControls(status).showSend ? 'now' : 'queue';
}

/**
 * 统一的发送快捷键判定：
 * - `Enter`（含 `Shift + Enter`）统一作为换行，不触发发送；
 * - `Ctrl + Enter` 或 `Command(Meta) + Enter` 触发发送。
 */
export function isComposerSendShortcut(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey?: boolean;
}): boolean {
  return (
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.altKey &&
    (event.metaKey || event.ctrlKey)
  );
}

/** 会话上下文的水位等级。 */
export type ContextLevel = 'ok' | 'warn' | 'critical';

/**
 * 会话上下文的水位等级，按已用 Token 绝对值判定。
 *
 * 这里不用「已用 / 窗口」的百分比：不同模型的窗口大小差异很大（1M 与 200K
 * 差五倍），同一个百分比在不同模型上意味着完全不同的代价。绝对 Token 数
 * 才能说明「这个会话已经聊得很贵了」。
 */
export function contextLevel(used: number | undefined): ContextLevel {
  if (used === undefined) return 'ok';
  if (used >= CONTEXT_CRITICAL_TOKENS) return 'critical';
  if (used >= CONTEXT_WARN_TOKENS) return 'warn';
  return 'ok';
}
