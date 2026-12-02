/**
 * Cloudflare Access answers an expired session with a redirect to its login
 * page. A browser's `fetch` follows that redirect by default, so an API call
 * silently turns into "load the HTML login page" and the caller only sees a
 * JSON parse error — the user sees a generic "failed to load" error with no
 * hint that they just need to sign in again.
 *
 * The WebSocket handshake cannot follow a redirect at all, so the same expired
 * session also kills the socket. Both paths report the wall through here, and
 * the client turns it into an explicit "sign in again" state.
 */
export const AUTH_WALL_EVENT = 'agy:auth-wall';

export function notifyAuthWall(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(AUTH_WALL_EVENT));
}

export function onAuthWall(handler: () => void): () => void {
  window.addEventListener(AUTH_WALL_EVENT, handler);
  return () => window.removeEventListener(AUTH_WALL_EVENT, handler);
}
