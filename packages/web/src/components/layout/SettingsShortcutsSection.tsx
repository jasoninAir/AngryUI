import { Keyboard } from 'lucide-react';
import { useT } from '../../i18n';
import { HOTKEY_BINDINGS, formatHotkey } from '../../lib/hotkeys';

/** The shortcut branch: every desktop shortcut, rendered from the key table. */
export function SettingsShortcutsSection() {
  const t = useT();

  return (
    <section className="py-4 first:pt-0 last:pb-0">
      <div className="mb-1 flex items-center gap-2 text-title-small font-medium text-on-surface">
        <Keyboard className="h-4 w-4 text-primary" />
        {t('settings.shortcutsTitle')}
      </div>
      <div className="mb-3 text-body-small leading-relaxed text-on-surface-variant">
        {t('settings.shortcutsHint')}
      </div>
      <div className="space-y-1.5">
        {HOTKEY_BINDINGS.map((binding) => (
          <div
            key={binding.id}
            className="flex items-center justify-between gap-3 rounded-xl bg-surface-container px-3.5 py-2.5"
          >
            <span className="min-w-0 text-body-medium text-on-surface">{t(binding.label)}</span>
            <kbd className="shrink-0 rounded-md border border-outline-variant bg-surface-container-lowest px-2 py-0.5 font-mono text-label-medium text-on-surface">
              {formatHotkey(binding)}
            </kbd>
          </div>
        ))}
      </div>
    </section>
  );
}
