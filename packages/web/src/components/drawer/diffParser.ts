/**
 * Minimal, dependency-free unified diff parser used by the file-diff drawer.
 *
 * The parser is intentionally forgiving: it never throws on malformed input and
 * always returns a flat list of {@link DiffLine} entries so the UI can render
 * the diff line by line.
 */

/** Kind of a parsed diff row. */
export type DiffLineType = 'add' | 'del' | 'context' | 'hunk' | 'meta';

/**
 * A single row of a parsed unified diff.
 *
 * - `add` / `del` / `context`: a body row. `content` holds the source text
 *   *without* the leading `+` / `-` / space marker. `oldLine` / `newLine`
 *   hold the 1-based line numbers in the original / new file (`null` when the
 *   row does not exist on that side).
 * - `hunk`: a `@@ -a,b +c,d @@` header. `oldLine` / `newLine` hold the first
 *   line numbers described by the header.
 * - `meta`: everything else (file headers, `index` lines, binary markers,
 *   `\ No newline at end of file`, ...). Line numbers are always `null`.
 */
export interface DiffLine {
  type: DiffLineType;
  content: string;
  oldLine: number | null;
  newLine: number | null;
}

/** Matches `@@ -oldStart[,oldCount] +newStart[,newCount] @@ optional heading`. */
const HUNK_HEADER_PATTERN = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/** Git writes this marker when a file does not end with a newline. */
const NO_NEWLINE_PREFIX = '\\';

/** Header prefixes that only ever appear outside of a hunk body. */
const FILE_HEADER_PREFIXES = ['--- ', '+++ '];

/**
 * Split a diff into logical lines, tolerating CRLF / CR endings and dropping
 * the empty trailing element produced by a final newline.
 */
function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const parts = normalized.split('\n');
  if (parts.length > 0 && parts[parts.length - 1] === '') {
    parts.pop();
  }
  return parts;
}

function metaLine(content: string): DiffLine {
  return { type: 'meta', content, oldLine: null, newLine: null };
}

/**
 * Parse a unified diff into a flat list of {@link DiffLine} rows.
 *
 * Supported constructs:
 * - file / metadata headers (`diff --git`, `index`, `--- a/f`, `+++ b/f`,
 *   `new file mode`, `Binary files ... differ`, ...) -> `meta`
 * - hunk headers (`@@ -1,3 +1,4 @@`) -> `hunk`
 * - body rows (`+`, `-`, ` `) -> `add` / `del` / `context` with accurate
 *   old/new line numbers
 * - `\ No newline at end of file` -> `meta`, never shifting any line counter
 */
export function parseUnifiedDiff(diffText: string): DiffLine[] {
  const lines: DiffLine[] = [];
  if (typeof diffText !== 'string' || diffText.length === 0) {
    return lines;
  }

  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  let remainingOld = 0;
  let remainingNew = 0;

  for (const raw of splitLines(diffText)) {
    const hunkMatch = HUNK_HEADER_PATTERN.exec(raw);
    if (hunkMatch) {
      const oldStart = Number.parseInt(hunkMatch[1] as string, 10);
      const oldCount = hunkMatch[2] === undefined ? 1 : Number.parseInt(hunkMatch[2] as string, 10);
      const newStart = Number.parseInt(hunkMatch[3] as string, 10);
      const newCount = hunkMatch[4] === undefined ? 1 : Number.parseInt(hunkMatch[4] as string, 10);

      inHunk = true;
      oldLine = oldStart;
      newLine = newStart;
      remainingOld = oldCount;
      remainingNew = newCount;

      lines.push({ type: 'hunk', content: raw, oldLine: oldStart, newLine: newStart });
      continue;
    }

    if (inHunk) {
      // The "no newline" marker belongs to the preceding row but must never
      // advance either counter.
      if (raw.startsWith(NO_NEWLINE_PREFIX)) {
        lines.push(metaLine(raw));
        continue;
      }

      const exhausted = remainingOld <= 0 && remainingNew <= 0;
      const marker = raw.charAt(0);

      if (exhausted && FILE_HEADER_PREFIXES.some((prefix) => raw.startsWith(prefix))) {
        // A new file section starts here, not a deleted/added row.
        inHunk = false;
      } else if (marker === '+') {
        lines.push({ type: 'add', content: raw.slice(1), oldLine: null, newLine });
        newLine += 1;
        remainingNew -= 1;
        continue;
      } else if (marker === '-') {
        lines.push({ type: 'del', content: raw.slice(1), oldLine, newLine: null });
        oldLine += 1;
        remainingOld -= 1;
        continue;
      } else if (marker === ' ') {
        lines.push({ type: 'context', content: raw.slice(1), oldLine, newLine });
        oldLine += 1;
        newLine += 1;
        remainingOld -= 1;
        remainingNew -= 1;
        continue;
      } else if (raw.length === 0 && !exhausted) {
        // Blank body line whose trailing whitespace was stripped upstream.
        lines.push({ type: 'context', content: '', oldLine, newLine });
        oldLine += 1;
        newLine += 1;
        remainingOld -= 1;
        remainingNew -= 1;
        continue;
      } else {
        // Anything else terminates the hunk body.
        inHunk = false;
      }
    }

    lines.push(metaLine(raw));
  }

  return lines;
}

export default parseUnifiedDiff;
