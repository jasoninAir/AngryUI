/**
 * Which working directories the sidebar keeps open.
 *
 * The "all" scope works as an accordion: opening one working directory folds
 * the others away, so the tree never turns into a wall of open lists. The
 * "active" and "archived" scopes keep every working directory open by
 * default, so the session being worked on is one tap away.
 */

export type SessionFilter = 'all' | 'active';

export type GroupScope = 'all' | 'active' | 'archived';

export interface GroupExpansionState {
  /**
   * Id of the only group left open in the "all" scope.
   * `undefined` means the user never touched the accordion (the unassigned
   * bucket starts open), `null` means the user closed the last open group.
   */
  accordionGroupId: string | null | undefined;
  /** Per-group manual collapses for the scopes that allow several open groups. */
  collapsedGroups: Record<'active' | 'archived', Record<string, boolean>>;
}

export const initialGroupExpansion: GroupExpansionState = {
  accordionGroupId: undefined,
  collapsedGroups: { active: {}, archived: {} },
};

/** The archived browser wins over the filter chips: it lists archives, not live work. */
export function scopeFor(sessionFilter: SessionFilter, showArchived: boolean): GroupScope {
  if (showArchived) return 'archived';
  return sessionFilter === 'active' ? 'active' : 'all';
}

export function isGroupCollapsed(
  state: GroupExpansionState,
  scope: GroupScope,
  groupId: string,
  isUnassigned: boolean,
): boolean {
  if (scope === 'all') {
    if (state.accordionGroupId !== undefined) return groupId !== state.accordionGroupId;
    // Untouched accordion: only the unassigned bucket starts open.
    return !isUnassigned;
  }
  return state.collapsedGroups[scope][groupId] ?? false;
}

export function toggleGroup(
  state: GroupExpansionState,
  scope: GroupScope,
  groupId: string,
  isUnassigned: boolean,
): GroupExpansionState {
  const wasExpanded = !isGroupCollapsed(state, scope, groupId, isUnassigned);
  if (scope === 'all') {
    // Opening a group closes whichever one was open; closing it leaves none open.
    return { ...state, accordionGroupId: wasExpanded ? null : groupId };
  }
  return {
    ...state,
    collapsedGroups: {
      ...state.collapsedGroups,
      [scope]: { ...state.collapsedGroups[scope], [groupId]: wasExpanded },
    },
  };
}
