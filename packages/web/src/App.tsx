import { useEffect } from 'react';
import { ChatStream } from './components/chat/ChatStream';
import { Composer } from './components/composer/Composer';
import { InspectorDrawer } from './components/drawer/InspectorDrawer';
import { SettingsModal } from './components/layout/SettingsModal';
import { TopBar } from './components/layout/TopBar';
import { SidebarDrawer } from './components/sidebar/SidebarDrawer';
import { useAppStore } from './stores/appStore';

export function App() {
  const init = useAppStore((s) => s.init);

  useEffect(() => {
    void init();
  }, [init]);

  return (
    <div className="flex h-screen h-[var(--vhp)] w-full max-w-full overflow-hidden bg-transparent text-ink">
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
