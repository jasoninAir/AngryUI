import { useEffect, useMemo, useRef } from 'react';
import { applyIndent, countLines } from './editorUtils';

/**
 * A minimal plain-text editor: a line-number gutter beside a `<textarea>`.
 *
 * It deliberately avoids a full editor framework — the drawer is narrow and
 * often used on a phone, where a plain textarea gives the best IME behaviour.
 * The component is self-contained so a richer editor can be swapped in later
 * without touching its callers.
 */
export function TextEditor({
  value,
  onChange,
  onSave,
  onCancel,
  label,
}: {
  value: string;
  onChange: (next: string) => void;
  onSave: () => void;
  onCancel: () => void;
  label: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const pendingSelection = useRef<{ start: number; end: number } | null>(null);

  const lineNumbers = useMemo(() => {
    const total = countLines(value);
    const numbers: string[] = [];
    for (let i = 1; i <= total; i += 1) numbers.push(String(i));
    return numbers.join('\n');
  }, [value]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    if (!pendingSelection.current) {
      const end = textarea.value.length;
      textarea.setSelectionRange(end, end);
    }
  }, []);

  // Restore the caret after React applied an indent edit to the textarea value.
  useEffect(() => {
    const selection = pendingSelection.current;
    const textarea = textareaRef.current;
    if (!selection || !textarea) return;
    pendingSelection.current = null;
    const max = textarea.value.length;
    const start = Math.min(selection.start, max);
    const end = Math.min(selection.end, max);
    textarea.setSelectionRange(start, end);
    textarea.focus();
  }, [value]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;

    if (event.key === 'Tab') {
      event.preventDefault();
      const textarea = event.currentTarget;
      const result = applyIndent(
        textarea.value,
        textarea.selectionStart,
        textarea.selectionEnd,
        event.shiftKey,
      );
      // Nothing to indent (e.g. outdenting an unindented line): leave the caret alone.
      if (result.text === textarea.value) return;
      pendingSelection.current = { start: result.start, end: result.end };
      onChange(result.text);
      return;
    }

    if (event.key === 's' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      onSave();
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <div className="flex h-[60vh] min-h-[220px] overflow-hidden rounded-2xl bg-code-bg">
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="shrink-0 select-none overflow-hidden border-r border-white/10 px-2 py-3 text-right font-mono text-[13px] leading-5 text-code-ink/40"
      >
        <pre className="m-0 font-mono">{lineNumbers}</pre>
      </div>
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        onScroll={(event) => {
          if (gutterRef.current) {
            gutterRef.current.scrollTop = event.currentTarget.scrollTop;
          }
        }}
        aria-label={label}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        wrap="off"
        className="h-full min-w-0 flex-1 resize-none overflow-auto bg-transparent px-3 py-3 font-mono text-[13px] leading-5 whitespace-pre text-code-ink outline-none"
      />
    </div>
  );
}
