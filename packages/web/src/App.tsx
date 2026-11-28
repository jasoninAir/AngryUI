import { useEffect } from 'react';
import { ChatStream } from './components/chat/ChatStream';
import { LogoLoader } from './components/common/LogoLoader';
import { TooltipLayer } from './components/common/TooltipLayer';
import { Composer } from './components/composer/Composer';
import { InspectorDrawer } from './components/drawer/InspectorDrawer';
import { SettingsModal } from './components/layout/SettingsModal';
import { TopBar } from './components/layout/TopBar';
import { SidebarDrawer } from './components/sidebar/SidebarDrawer';
import { useT } from './i18n';
import { installAudioUnlock } from './lib/soundPlayer';
import { useHotkeys } from './lib/useHotkeys';
import { useAppStore } from './stores/appStore';

export function App() {
  const init = useAppStore((s) => s.init);
  const initialized = useAppStore((s) => s.initialized);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessionTitle = useAppStore(
    (s) => (s.activeSessionId ? s.snapshots[s.activeSessionId]?.title : undefined),
  );
  const t = useT();

  useEffect(() => {
    void init();
  }, [init]);

  // Browsers keep audio suspended until the user interacts with the page.
  useEffect(() => {
    installAudioUnlock();
  }, []);

  // Desktop-only shortcuts.
  useHotkeys();

  // The boot splash in index.html covers the same moment with pure HTML, so
  // this is only a safety net: it paints on the very first frame if the
  // splash is not there yet.
  if (!initialized) {
    return (
      <div className="app-shell grid place-items-center bg-canvas">
        <LogoLoader label={t('app.loading')} />
      </div>
    );
  }

  return (
    <div className="app-shell flex w-full max-w-full overflow-hidden bg-transparent text-ink">
      <SidebarDrawer />
      {/* The drawer colour fills the row, so the rounded corners of the
          session area reveal the same grey the drawers use. */}
      <div className="flex min-w-0 flex-1 overflow-hidden bg-drawer">
        <div className="@container relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-page">
          <h1 className="sr-only">{sessionTitle || t('app.remoteTitle')}</h1>
          <TopBar />
          <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ChatStream />
            <Composer />
          </main>
        </div>
        <InspectorDrawer />
      </div>
      <SettingsModal />
      <TooltipLayer />
    </div>
  );
}

export default App;
