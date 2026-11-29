import { describe, expect, it } from 'vitest';
import { useOutlineStore } from '../stores/outlineStore';

describe('outlineStore jump handling', () => {
  it('clears the jump once it has been served', () => {
    const store = useOutlineStore.getState();
    store.requestJump('outline-turn-user-1');
    expect(useOutlineStore.getState().jump?.targetId).toBe('outline-turn-user-1');

    useOutlineStore.getState().clearJump();
    expect(useOutlineStore.getState().jump).toBeNull();
  });

  it('bumps the sequence on every request so repeats still fire', () => {
    const store = useOutlineStore.getState();
    store.requestJump('outline-turn-user-1');
    const first = useOutlineStore.getState().jump?.seq;
    useOutlineStore.getState().requestJump('outline-turn-user-1');
    const second = useOutlineStore.getState().jump?.seq;

    expect(second).toBeGreaterThan(first ?? 0);
  });
});
