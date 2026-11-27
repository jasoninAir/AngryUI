import type { SessionListItem } from '@agy-acp/shared';

/**
 * What the sidebar's "Active" scope shows.
 *
 * A session counts as active while its worker is still alive on this machine:
 * running a turn, waiting for an approval, sitting in standby, or finished
 * with work done. Once the server reaps the idle worker the session leaves
 * this scope again and only shows in the full session list.
 */
export function isActiveSession(
  session: Pick<
    SessionListItem,
    'status' | 'pendingPermissionCount' | 'isLoaded' | 'hasCompletedWork'
  >,
): boolean {
  if (session.status === 'running') return true;
  if (session.status === 'awaiting_permission') return true;
  if (session.pendingPermissionCount > 0) return true;
  // Standby: loaded here, nothing to do.
  if (session.isLoaded) return true;
  // Complete: the turn finished, but the worker is still alive.
  if (session.hasCompletedWork) return true;
  return false;
}
