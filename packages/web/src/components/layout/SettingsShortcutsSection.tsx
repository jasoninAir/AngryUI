import { Keyboard } from 'lucide-react';
import { useT, type MessageKey } from '../../i18n';
import { HOTKEY_BINDINGS, formatHotkey, isApplePlatform } from '../../lib/hotkeys';

/** The shortcut branch: every desktop shortcut, rendered from the key table. */
export function SettingsShortcutsSection() {
  const t = useT();
  const apple = isApplePlatform();
  const entries: Array<{ id: string; label: MessageKey; keys: string }> = [
    {
      id: 'composer.send',
      label: 'settings.shortcutSend',
      keys: apple ? '⌘↵ / Ctrl+Enter' : 'Ctrl+Enter / ⌘↵',
    },
    {
      id: 'composer.newline',
      label: 'settings.shortcutNewline',
      keys: 'Enter',
    },
    ...HOTKEY_BINDINGS.map((binding) => ({
      id: binding.id,
      label: binding.label,
      keys: formatHotkey(binding),
    })),
  ];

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
        {entries.map((entry) => (
          <div
            key={entry.id}
            className="flex items-center justify-between gap-3 rounded-xl bg-surface-container px-3.5 py-2.5"
          >
            <span className="min-w-0 text-body-medium text-on-surface">{t(entry.label)}</span>
            <kbd className="shrink-0 rounded-md border border-outline-variant bg-surface-container-lowest px-2 py-0.5 font-mono text-label-medium text-on-surface">
              {entry.keys}
            </kbd>
          </div>
        ))}
      </div>
    </section>
  );
}
