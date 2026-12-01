import { useEffect, useMemo, useRef } from 'react';

/**
 * A code preview that points at one line.
 *
 * The plain preview is a single `<pre>`, which cannot point at a line. A link
 * that names a line (`file.ts#L42`) needs the lines to be separate elements
 * so the one it asks for can be highlighted and scrolled into view.
 */
export function LineAnchoredCode({
  content,
  focusLine,
  className,
}: {
  content: string;
  focusLine: number;
  className?: string;
}) {
  const lines = useMemo(() => content.split('\n'), [content]);
  const targetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    targetRef.current?.scrollIntoView({ block: 'center' });
  }, [focusLine, content]);

  return (
    <div className={`overflow-auto font-mono text-body-small ${className ?? ''}`}>
      {lines.map((line, index) => {
        const lineNumber = index + 1;
        const isTarget = lineNumber === focusLine;
        return (
          <div
            key={lineNumber}
            ref={isTarget ? targetRef : undefined}
            className={`flex gap-3 px-3.5 ${
              isTarget ? 'bg-primary-container text-on-primary-container' : ''
            }`}
          >
            <span className="w-10 shrink-0 select-none text-right text-label-small opacity-60">
              {lineNumber}
            </span>
            <span className="whitespace-pre">{line || ' '}</span>
          </div>
        );
      })}
    </div>
  );
}
