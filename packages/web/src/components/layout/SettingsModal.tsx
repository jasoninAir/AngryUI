import { useEffect } from 'react';
import { Bot, Keyboard, Server, SlidersHorizontal, X, type LucideIcon } from 'lucide-react';
import { useT, type MessageKey } from '../../i18n';
import { resolveSettingsTab, useIsDesktopBrowser } from '../../lib/device';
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
  const dialogRef = useModalDialog<HTMLDialogElement>(settingsOpen);
  const isDesktop = useIsDesktopBrowser();
  const activeTab = resolveSettingsTab(settingsTab, isDesktop);
  const visibleTabs = isDesktop ? TABS : TABS.filter((tab) => tab.id !== 'shortcuts');

  useEffect(() => {
    if (!isDesktop && settingsTab === 'shortcuts') {
      setSettingsTab('general');
    }
  }, [isDesktop, settingsTab, setSettingsTab]);

  if (!settingsOpen) return null;

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, unknown>)}
      onCancel={(e) => {
        e.preventDefault();
        setSettingsOpen(false);
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) setSettingsOpen(false);
      }}
      className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center bg-transparent p-0 sm:items-center sm:p-4"
    >
      <div className="safe-bottom flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[28px] bg-surface-container-high shadow-level-3 sm:rounded-[28px]">
        <div className="flex items-center justify-between px-6 pt-5 pb-3">
          <div className="flex items-center gap-2.5">
            <Server className="h-5 w-5 text-primary" />
            <h3 className="text-title-large font-medium text-on-surface">
              {t('settings.title')}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="m3-touch m3-state-surface flex h-10 w-10 items-center justify-center rounded-full text-on-surface-variant"
            aria-label={t('settings.close')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* M3 Primary Tabs */}
        <div role="tablist" className="flex items-center border-b border-outline-variant px-2">
          {visibleTabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setSettingsTab(tab.id)}
                className={`relative flex min-h-[48px] flex-1 items-center justify-center gap-2 px-2 text-title-small font-medium transition-colors ${
                  selected
                    ? 'text-primary'
                    : 'm3-state-surface text-on-surface-variant'
                }`}
              >
                <tab.icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{t(tab.label)}</span>
                {selected && (
                  <span className="absolute right-4 bottom-0 left-4 h-[3px] rounded-t-full bg-primary" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex-1 divide-y divide-outline-variant/60 overflow-y-auto px-6 py-4 text-body-medium">
          {activeTab === 'general' && <SettingsGeneralSection />}
          {activeTab === 'agent' && <SettingsAgentSection />}
          {isDesktop && activeTab === 'shortcuts' && <SettingsShortcutsSection />}
        </div>

        <div className="flex justify-end border-t border-outline-variant/60 px-6 pt-3 pb-4">
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="m3-touch m3-state-surface min-h-[40px] rounded-full px-5 text-label-large font-medium text-primary"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
