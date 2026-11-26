import { useEffect } from 'react';
import { useAppStore } from '../stores/appStore';
import { matchHotkey, type HotkeyId } from './hotkeys';
import { useMediaQuery } from './useMediaQuery';

/** Drawers only dock on wide screens; below that a hotkey just opens them. */
const WIDE_QUERY = '(min-width: 1024px)';

/**
 * Runs a shortcut. The drawer branches mirror the pin buttons in the drawer
 * headers, so a shortcut and a click always do the same thing.
 */
function runHotkey(id: HotkeyId): void {
  const store = useAppStore.getState();
  const wide =
    typeof window !== 'undefined' && window.matchMedia(WIDE_QUERY).matches;

  switch (id) {
    case 'sidebar.pin':
      if (wide) {
        store.setSidebarPinned(!store.sidebarPinned);
        store.setSidebarOpen(false);
      } else {
        store.setSidebarOpen(true);
      }
      break;
    case 'inspector.pin':
      if (!wide) {
        store.setInspectorOpen(true);
        break;
      }
      if (store.inspectorPinned) {
        store.setInspectorPinned(false);
        store.setInspectorOpen(false);
      } else {
        store.setInspectorOpen(true);
        store.setInspectorPinned(true);
      }
      break;
    case 'settings.open':
      store.setSettingsOpen(true);
      break;
    case 'settings.shortcuts':
      store.setSettingsTab('shortcuts');
      store.setSettingsOpen(true);
      break;
    case 'config.model':
      store.requestConfigPicker('model');
      break;
    case 'config.thought':
      store.requestConfigPicker('thought_level');
      break;
    case 'config.mode':
      store.requestConfigPicker('mode');
      break;
    case 'quota.refresh':
      store.requestQuotaPanel();
      void store.refreshQuota(true);
      break;
  }
}

/**
 * Desktop-only keyboard shortcuts.
 *
 * Mobile browsers have no keyboard to speak of and their on-screen keyboards
 * steal the modifier keys, so the listener is only installed when the
 * pointer is a mouse or a trackpad.
 */
export function useHotkeys(): void {
  const isDesktop = useMediaQuery('(hover: hover) and (pointer: fine)');

  useEffect(() => {
    if (!isDesktop) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const id = matchHotkey(event);
      if (!id) return;
      event.preventDefault();
      runHotkey(id);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isDesktop]);
}
