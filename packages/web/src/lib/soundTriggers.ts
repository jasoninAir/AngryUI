import type { SessionOverviewItem } from '@agy-acp/shared';

export type SoundCue = 'permission' | 'completion';

export interface SoundCueDecision {
  sessionId: string;
  cue: SoundCue;
}

/**
 * The sound cue implied by a session's overview transition.
 *
 * `prev` is undefined for a session seen for the first time (the very first
 * overview, or a session created after it) — there we stay silent: we cannot
 * tell "just started waiting" from "has been waiting since yesterday".
 */
export function nextSoundCue(
  prev: SessionOverviewItem | undefined,
  next: SessionOverviewItem,
): SoundCue | null {
  if (!prev) return null;
  if (next.status === 'awaiting_permission' && prev.status !== 'awaiting_permission') {
    return 'permission';
  }
  if (next.lastCompletedAt && next.lastCompletedAt !== prev.lastCompletedAt) {
    return 'completion';
  }
  return null;
}

/**
 * An approval blocks the whole task, so it always rings. A completion only
 * rings when the user is not already looking at it.
 */
export function isCueAudible(
  cue: SoundCue,
  context: { isActiveSession: boolean; pageVisible: boolean },
): boolean {
  if (cue === 'permission') return true;
  return !(context.isActiveSession && context.pageVisible);
}

export function collectSoundCues(
  prevOverview: Record<string, SessionOverviewItem>,
  nextItems: SessionOverviewItem[],
  context: { activeSessionId: string | null; pageVisible: boolean },
): SoundCueDecision[] {
  const decisions: SoundCueDecision[] = [];
  for (const item of nextItems) {
    const cue = nextSoundCue(prevOverview[item.sessionId], item);
    if (!cue) continue;
    const isActiveSession = context.activeSessionId === item.sessionId;
    if (!isCueAudible(cue, { isActiveSession, pageVisible: context.pageVisible })) continue;
    decisions.push({ sessionId: item.sessionId, cue });
  }
  return decisions;
}
