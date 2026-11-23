import type { ReactNode } from 'react';

/**
 * A scrollable code block.
 *
 * The WebKit guidance asks for two things on a scrollable `<pre>`: it must be
 * reachable with the keyboard (`tabindex="0"`) and it must expose a name
 * (`role="region"` plus `aria-label`), otherwise a screen reader announces an
 * anonymous scrolling box.
 */
export function ScrollablePre({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <pre
      tabIndex={0}
      role="region"
      aria-label={label}
      className={className ?? 'overflow-auto'}
    >
      {children}
    </pre>
  );
}
