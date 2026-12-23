import { X } from 'lucide-react';
import { useT } from '../../i18n';
import { useAppStore } from '../../stores/appStore';

/**
 * Floating Material Design 3 Snackbar for transient global errors.
 *
 * Uses `inverse-surface` / `inverse-on-surface` and avoids obstructing the top
 * app bar or pushing the conversation scroll area.
 */
export function GlobalSnackbar() {
  const t = useT();
  const globalError = useAppStore((s) => s.globalError);
  const clearError = useAppStore((s) => s.clearError);

  if (!globalError) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{ bottom: 'calc(var(--composer-h, 0px) + 0.75rem)' }}
      className="fixed left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-lg bg-inverse-surface px-4 py-3 text-body-medium text-inverse-on-surface shadow-level-3"
    >
      <span className="min-w-0 flex-1 break-words">{globalError}</span>
      <button
        type="button"
        onClick={clearError}
        aria-label={t('topbar.dismissError')}
        className="m3-touch flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-inverse-primary transition-colors hover:bg-inverse-on-surface/10 active:bg-inverse-on-surface/15"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
