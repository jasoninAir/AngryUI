import { useEffect, useRef } from 'react';

/**
 * Keeps a `<dialog>` in sync with an `open` flag via `showModal()` / `close()`.
 *
 * `showModal()` gives us, natively: focus trapping, Esc to dismiss, an inert
 * background and placement in the top layer — none of which the previous
 * hand-rolled `fixed inset-0` panels had.
 *
 * Pair the returned ref with `onCancel` (sync React state when Esc closes the
 * dialog) and an outside-click handler that compares `event.target` with the
 * dialog element.
 */
export function useModalDialog<T extends HTMLDialogElement = HTMLDialogElement>(
  open: boolean,
) {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  return ref;
}