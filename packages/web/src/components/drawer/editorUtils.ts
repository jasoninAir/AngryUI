/**
 * Pure text-editing helpers shared by the file editor.
 *
 * Kept free of DOM references so they can be unit tested in the node test
 * environment (the web package has no DOM test setup).
 */

export interface IndentResult {
  text: string;
  start: number;
  end: number;
}

const INDENT_UNIT = '  ';

function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(Math.max(value, min), max);
}

function leadingWhitespace(line: string): string {
  const match = /^[ \t]*/.exec(line);
  return match ? match[0] : '';
}

/** Removes one indent level from the start of a line. */
function outdentLine(line: string): { text: string; removed: number } {
  const ws = leadingWhitespace(line);
  if (!ws) return { text: line, removed: 0 };
  // A tab is a full indent level on its own, never split it.
  if (ws.startsWith('\t')) return { text: line.slice(1), removed: 1 };
  const remove = Math.min(ws.length, INDENT_UNIT.length);
  return { text: line.slice(remove), removed: remove };
}

/**
 * Indents (or outdents) every line touched by the selection.
 *
 * Returns the new text plus the selection range that maps onto it, so the
 * caller can restore the caret without recomputing offsets.
 */
export function applyIndent(
  text: string,
  start: number,
  end: number,
  outdent = false,
): IndentResult {
  const safeStart = clamp(start, 0, text.length);
  const safeEnd = clamp(end, safeStart, text.length);

  const blockStart = text.lastIndexOf('\n', safeStart - 1) + 1;
  const newlineAt = text.indexOf('\n', safeEnd);
  const blockEnd = newlineAt === -1 ? text.length : newlineAt;
  const lines = text.slice(blockStart, blockEnd).split('\n');

  if (!outdent) {
    const nextBlock = lines.map((line) => INDENT_UNIT + line).join('\n');
    return {
      text: text.slice(0, blockStart) + nextBlock + text.slice(blockEnd),
      start: safeStart + INDENT_UNIT.length,
      end: safeEnd + INDENT_UNIT.length * lines.length,
    };
  }

  let totalRemoved = 0;
  let firstRemoved = 0;
  const outdented = lines.map((line, index) => {
    const result = outdentLine(line);
    totalRemoved += result.removed;
    if (index === 0) firstRemoved = result.removed;
    return result.text;
  });

  return {
    text: text.slice(0, blockStart) + outdented.join('\n') + text.slice(blockEnd),
    start: Math.max(blockStart, safeStart - firstRemoved),
    end: Math.max(blockStart, safeEnd - totalRemoved),
  };
}

/** True when the draft differs from the content that was loaded. */
export function isDirty(original: string, draft: string): boolean {
  return original !== draft;
}

/** Number of lines a text blob has (an empty blob counts as one line). */
export function countLines(text: string): number {
  if (text === '') return 1;
  return text.split('\n').length;
}
