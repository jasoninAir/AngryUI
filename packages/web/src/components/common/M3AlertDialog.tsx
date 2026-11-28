import { useModalDialog } from '../../lib/useModalDialog';

/**
 * Material Design 3 Alert Dialog built on native `<dialog>`.
 *
 * Replaces browser `window.confirm` dialogs with a themed, keyboard-accessible
 * confirmation modal.
 */
export function M3AlertDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const dialogRef = useModalDialog<HTMLDialogElement>(open);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !busy) onCancel();
      }}
      className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-center justify-center bg-transparent p-4"
    >
      <div className="w-full max-w-[360px] rounded-[28px] bg-surface-container-high p-6 shadow-level-3">
        <h3 className="text-title-large font-medium text-on-surface">{title}</h3>
        <p className="mt-3 text-body-medium leading-relaxed text-on-surface-variant">
          {description}
        </p>
        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="m3-touch m3-state-surface min-h-[40px] rounded-full px-4 text-label-large font-medium text-primary disabled:opacity-38"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onConfirm()}
            className={`m3-touch m3-state-primary min-h-[40px] rounded-full px-6 text-label-large font-medium disabled:opacity-38 ${
              destructive ? 'bg-error text-on-error' : 'bg-primary text-on-primary'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
