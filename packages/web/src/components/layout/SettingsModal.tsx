import { Bot, Keyboard, RefreshCw, Server, SlidersHorizontal, X, type LucideIcon } from 'lucide-react';
import { useT, type MessageKey } from '../../i18n';
import { useModalDialog } from '../../lib/useModalDialog';
import { useAppStore, type SettingsTab } from '../../stores/appStore';
import { SettingsAgentSection } from './SettingsAgentSection';
import { SettingsGeneralSection } from './SettingsGeneralSection';
import { SettingsShortcutsSection } from './SettingsShortcutsSection';

const TABS: Array<{ id: SettingsTab; label: MessageKey; icon: LucideIcon }> = [
  { id: 'general', label: 'settings.tabGeneral', icon: SlidersHorizontal },
  { id: 'agent', label: 'settings.tabAgent', icon: Bot },
  { id: 'shortcuts', label: 'settings.tabShortcuts', icon: Keyboard },
];

export function SettingsModal() {
  const t = useT();
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const settingsTab = useAppStore((s) => s.settingsTab);
  const setSettingsTab = useAppStore((s) => s.setSettingsTab);
  const refreshHealth = useAppStore((s) => s.refreshHealth);
  const dialogRef = useModalDialog<HTMLDialogElement>(settingsOpen);

  if (!settingsOpen) return null;

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        setSettingsOpen(false);
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) setSettingsOpen(false);
      }}
      className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center bg-transparent p-0 sm:items-center"
    >
      <div className="safe-bottom flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-2xl shadow-black/50 sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-accent" />
            <h3 className="text-[0.8125rem] font-medium tracking-tight text-ink">
              {t('settings.title')}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-veil hover:text-ink"
            aria-label={t('settings.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div role="tablist" className="flex items-center gap-1 border-b border-line px-3 py-2">
          {TABS.map((tab) => {
            const selected = settingsTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setSettingsTab(tab.id)}
                className={`flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg px-2 text-[0.6875rem] transition-colors ${
                  selected
                    ? 'bg-veil-strong text-ink'
                    : 'text-ink-3 hover:bg-veil hover:text-ink-2'
                }`}
              >
                <tab.icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t(tab.label)}</span>
              </button>
            );
          })}
        </div>

        <div className="space-y-3 overflow-y-auto p-4 text-xs">
          {settingsTab === 'general' && <SettingsGeneralSection />}
          {settingsTab === 'agent' && <SettingsAgentSection />}
          {settingsTab === 'shortcuts' && <SettingsShortcutsSection />}
        </div>

        <div className="flex justify-end gap-2 border-t border-line p-3">
          <button
            type="button"
            onClick={() => void refreshHealth()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-medium text-on-accent hover:brightness-110"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('settings.redetect')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
