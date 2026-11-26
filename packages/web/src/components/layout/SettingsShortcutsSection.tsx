import { Keyboard } from 'lucide-react';
import { useT } from '../../i18n';
import { HOTKEY_BINDINGS, formatHotkey } from '../../lib/hotkeys';

/** The shortcut branch: every desktop shortcut, rendered from the key table. */
export function SettingsShortcutsSection() {
  const t = useT();

  return (
    <div className="rounded-xl border border-line bg-canvas/40 p-3.5">
      <div className="mb-2 flex items-center gap-1.5 text-ink">
        <Keyboard className="h-3.5 w-3.5 text-accent" />
        {t('settings.shortcutsTitle')}
      </div>
      <div className="mb-3 text-[0.6875rem] leading-relaxed text-ink-3">
        {t('settings.shortcutsHint')}
      </div>
      <div className="space-y-1.5">
        {HOTKEY_BINDINGS.map((binding) => (
          <div
            key={binding.id}
            className="flex items-center justify-between gap-3 rounded-lg bg-veil/40 px-2.5 py-1.5"
          >
            <span className="min-w-0 text-[0.6875rem] text-ink-2">{t(binding.label)}</span>
            <kbd className="shrink-0 rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[0.6875rem] text-ink">
              {formatHotkey(binding)}
            </kbd>
          </div>
        ))}
      </div>
    </div>
  );
}
