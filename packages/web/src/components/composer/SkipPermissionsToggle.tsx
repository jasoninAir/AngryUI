import { useState } from 'react';
import { ShieldCheck, ShieldOff } from 'lucide-react';
import { useT } from '../../i18n';
import { useAppStore } from '../../stores/appStore';

/**
 * Per-session approval exemption rendered as an explicit M3 Filter Chip.
 *
 * Uses both warning-container emphasis and distinct ShieldOff + Check icons
 * when enabled so the elevated privilege state is unmistakable without relying
 * on color alone.
 */
export function SkipPermissionsToggle({ sessionId }: { sessionId: string }) {
  const t = useT();
  const sessions = useAppStore((s) => s.sessionGroups);
  const setSessionSkipPermissions = useAppStore((s) => s.setSessionSkipPermissions);
  const [busy, setBusy] = useState(false);

  const enabled =
    sessions.some((group) =>
      group.sessions.some((s) => s.sessionId === sessionId && s.skipPermissions),
    ) ?? false;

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
      data-tip={enabled ? t('skip.enabledHint') : t('skip.disabledHint')}
      className={`m3-touch-y inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-2.5 py-0.5 text-label-medium font-medium transition-colors disabled:opacity-38 ${
        enabled
          ? 'bg-warning-container text-on-warning-container hover:brightness-95'
          : 'm3-state-surface bg-transparent text-on-surface-variant'
      }`}
    >
      {enabled ? (
        <ShieldOff className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
      )}
      <span className="hidden sm:inline">{t('skip.label')}</span>
    </button>
  );
}
