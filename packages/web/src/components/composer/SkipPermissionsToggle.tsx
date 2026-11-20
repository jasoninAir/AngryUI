import { useState } from 'react';
import { ShieldOff } from 'lucide-react';
import { useT } from '../../i18n';
import { useAppStore } from '../../stores/appStore';

/**
 * Per-session approval exemption. The flag lives on the worker process, so
 * toggling it restarts that session's worker (the CLI restores the history).
 */
export function SkipPermissionsToggle({ sessionId }: { sessionId: string }) {
  const t = useT();
  const sessions = useAppStore((s) => s.sessionGroups);
  const setSessionSkipPermissions = useAppStore((s) => s.setSessionSkipPermissions);
  const [busy, setBusy] = useState(false);

  const enabled =
    sessions.some((group) => group.sessions.some((s) => s.sessionId === sessionId && s.skipPermissions)) ??
    false;

  const toggle = async () => {
    setBusy(true);
    try {
      await setSessionSkipPermissions(sessionId, !enabled);
    } catch {
      /* keep the previous state */
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={t('skip.aria')}
      disabled={busy}
      onClick={() => void toggle()}
      title={enabled ? t('skip.enabledHint') : t('skip.disabledHint')}
      className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-md px-1.5 py-1 text-[11px] transition-colors disabled:opacity-50 sm:px-2 ${
        enabled
          ? 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/20'
          : 'text-ink-3 hover:bg-white/[0.04] hover:text-ink-2'
      }`}
    >
      <ShieldOff className="h-3.5 w-3.5 shrink-0" />
      <span className="hidden font-medium sm:inline">{t('skip.label')}</span>
    </button>
  );
}
