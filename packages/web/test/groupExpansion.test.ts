import { describe, expect, it } from 'vitest';
import {
  initialGroupExpansion,
  isGroupCollapsed,
  scopeFor,
  toggleGroup,
  type GroupExpansionState,
} from '../src/components/sidebar/groupExpansion';

const WS_A = 'ws-a';
const WS_B = 'ws-b';

function open(state: GroupExpansionState, id: string, unassigned = false) {
  return !isGroupCollapsed(state, 'all', id, unassigned);
}

describe('sidebar group expansion — all scope (accordion)', () => {
  it('starts with only the unassigned bucket open', () => {
    const state = initialGroupExpansion;
    expect(open(state, 'unassigned', true)).toBe(true);
    expect(open(state, WS_A)).toBe(false);
  });

  it('folds the other working directories away when one is opened', () => {
    let state = toggleGroup(initialGroupExpansion, 'all', WS_A, false);
    expect(open(state, WS_A)).toBe(true);
    expect(open(state, WS_B)).toBe(false);
    expect(open(state, 'unassigned', true)).toBe(false);

    state = toggleGroup(state, 'all', WS_B, false);
    expect(open(state, WS_B)).toBe(true);
    expect(open(state, WS_A)).toBe(false);
  });

  it('leaves none open when the open group is closed again', () => {
    let state = toggleGroup(initialGroupExpansion, 'all', WS_A, false);
    state = toggleGroup(state, 'all', WS_A, false);
    expect(open(state, WS_A)).toBe(false);
    expect(open(state, WS_B)).toBe(false);
    expect(open(state, 'unassigned', true)).toBe(false);
  });
});

describe('sidebar group expansion — active scope', () => {
  it('keeps every working directory open by default', () => {
    const state = initialGroupExpansion;
    expect(isGroupCollapsed(state, 'active', WS_A, false)).toBe(false);
    expect(isGroupCollapsed(state, 'active', WS_B, false)).toBe(false);
    expect(isGroupCollapsed(state, 'active', 'unassigned', true)).toBe(false);
  });

  it('still lets a single working directory be folded away', () => {
    const state = toggleGroup(initialGroupExpansion, 'active', WS_A, false);
    expect(isGroupCollapsed(state, 'active', WS_A, false)).toBe(true);
    expect(isGroupCollapsed(state, 'active', WS_B, false)).toBe(false);
  });
});

describe('sidebar group expansion — scope routing', () => {
  it('routes the archived browser away from the accordion', () => {
    expect(scopeFor('all', false)).toBe('all');
    expect(scopeFor('active', false)).toBe('active');
    expect(scopeFor('all', true)).toBe('archived');
    expect(scopeFor('active', true)).toBe('archived');
  });

  it('keeps the archived scope open for every working directory', () => {
    const state = initialGroupExpansion;
    expect(isGroupCollapsed(state, 'archived', WS_A, false)).toBe(false);
    expect(isGroupCollapsed(state, 'archived', WS_B, false)).toBe(false);
  });

  it('keeps the accordion state when the user moves to the active scope', () => {
    const state = toggleGroup(initialGroupExpansion, 'all', WS_A, false);
    expect(isGroupCollapsed(state, 'active', WS_A, false)).toBe(false);
    expect(open(state, WS_A)).toBe(true);
  });
});
