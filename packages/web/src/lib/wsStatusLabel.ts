import type { MessageKey, TranslateVars } from '../i18n/core';
import type { WsConnectionStatus } from '../services/wsClient';

type Translator = (key: MessageKey, vars?: TranslateVars) => string;

/**
 * Human-readable label for the live socket state.
 *
 * The raw status is an English-only enum, which left the connection dot
 * reading "connecting" in every locale — the one thing a user needs to read
 * when the socket is down.
 */
export function wsStatusLabel(t: Translator, status: WsConnectionStatus): string {
  const key: MessageKey =
    status === 'connected'
      ? 'topbar.wsConnected'
      : status === 'connecting'
        ? 'topbar.wsConnecting'
        : status === 'reconnecting'
          ? 'topbar.wsReconnecting'
          : status === 'unauthorized'
            ? 'topbar.wsUnauthorized'
            : 'topbar.wsDisconnected';
  return t(key);
}
