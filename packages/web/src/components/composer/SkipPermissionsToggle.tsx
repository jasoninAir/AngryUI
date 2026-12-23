import { useState } from 'react';
import { ShieldCheck, ShieldOff } from 'lucide-react';
import { useT } from '../../i18n';
import { useAppStore } from '../../stores/appStore';
import { useIsDesktopBrowser } from '../../lib/device';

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
  // The status bar is thin on a phone, so the chip gives up its touch padding.
  const isDesktop = useIsDesktopBrowser();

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
      className={`inline-flex items-center rounded-full font-medium transition-colors disabled:opacity-38 ${
        isDesktop
          ? 'm3-touch-y min-h-[32px] gap-1.5 px-2.5 py-0.5 text-label-medium'
          : 'm3-touch-y min-h-[40px] gap-1.5 px-2.5 py-1 text-label-medium'
      } ${
        enabled
          ? 'bg-warning-container text-on-warning-container hover:brightness-95'
          : 'm3-state-surface bg-transparent text-on-surface-variant'
      }`}
    >
      {enabled ? (
        <ShieldOff className={`shrink-0 ${isDesktop ? 'h-3.5 w-3.5' : 'h-4 w-4'}`} />
      ) : (
        <ShieldCheck className={`shrink-0 ${isDesktop ? 'h-3.5 w-3.5' : 'h-4 w-4'}`} />
      )}
      <span>{t('skip.label')}</span>
    </button>
  );
}
