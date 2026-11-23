import { useEffect } from 'react';
import { ChatStream } from './components/chat/ChatStream';
import { LogoLoader } from './components/common/LogoLoader';
import { Composer } from './components/composer/Composer';
import { InspectorDrawer } from './components/drawer/InspectorDrawer';
import { SettingsModal } from './components/layout/SettingsModal';
import { TopBar } from './components/layout/TopBar';
import { SidebarDrawer } from './components/sidebar/SidebarDrawer';
import { useT } from './i18n';
import { useAppStore } from './stores/appStore';

export function App() {
  const init = useAppStore((s) => s.init);
  const initialized = useAppStore((s) => s.initialized);
  const t = useT();

  useEffect(() => {
    void init();
  }, [init]);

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
      <div className="flex min-w-0 flex-1 overflow-hidden">
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-page">
          <TopBar />
          <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ChatStream />
            <Composer />
          </main>
        </div>
        <InspectorDrawer />
      </div>
      <SettingsModal />
    </div>
  );
}

export default App;
