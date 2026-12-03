import { lazy, Suspense, useEffect } from 'react';
import { ChatStream } from './components/chat/ChatStream';
import { GlobalSnackbar } from './components/common/GlobalSnackbar';
import { LogoLoader } from './components/common/LogoLoader';
import { TooltipLayer } from './components/common/TooltipLayer';
import { Composer } from './components/composer/Composer';
import { TopBar } from './components/layout/TopBar';
import { SidebarDrawer } from './components/sidebar/SidebarDrawer';

const InspectorDrawer = lazy(() =>
  import('./components/drawer/InspectorDrawer').then((m) => ({ default: m.InspectorDrawer })),
);
const SettingsModal = lazy(() =>
  import('./components/layout/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
import { useT } from './i18n';
import { installAudioUnlock } from './lib/soundPlayer';
import { useHotkeys } from './lib/useHotkeys';
import { useAppStore } from './stores/appStore';

export function App() {
  const init = useAppStore((s) => s.init);
  const initialized = useAppStore((s) => s.initialized);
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

  if (!initialized) {
    return (
      <div className="app-shell grid place-items-center bg-surface-container-low">
        <LogoLoader label={t('app.loading')} />
      </div>
    );
  }

  return (
    <div className="app-shell flex w-full max-w-full overflow-hidden bg-surface-container-low text-on-surface">
      <SidebarDrawer />
      <div className="flex min-w-0 flex-1 overflow-hidden bg-surface-container-low">
        <div className="@container relative flex min-w-0 flex-1 flex-col overflow-hidden bg-surface md:my-2 md:mr-2 md:rounded-2xl md:shadow-level-1">
          <h1 className="sr-only">{sessionTitle || t('app.remoteTitle')}</h1>
          <TopBar />
          <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ChatStream />
            <Composer />
          </main>
        </div>
        <Suspense fallback={null}>
          <InspectorDrawer />
        </Suspense>
      </div>
      <Suspense fallback={null}>
        <SettingsModal />
      </Suspense>
      <GlobalSnackbar />
      <TooltipLayer />
    </div>
  );
}

export default App;
