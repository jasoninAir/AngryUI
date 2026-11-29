import { create } from 'zustand';

export interface OutlineHeading {
  /** DOM id: `${messageId}-h${index}` — unique per message, never per text. */
  id: string;
  /** 1 for h1, 2 for h2, 3 for h3. */
  level: number;
  text: string;
  /** Offset from the top of the scroll content, in px. */
  top: number;
}

export interface OutlineTurn {
  /** Message id. */
  id: string;
  role: 'user' | 'assistant';
  /** First line of the prompt (user) or of the reply (assistant). */
  label: string;
  /** Offset from the top of the scroll content, in px. */
  top: number;
  headings: OutlineHeading[];
}

interface OutlineState {
  turns: OutlineTurn[];
  activeTurnId: string | null;
  activeHeadingId: string | null;
  /** Turns opened by hand; the turn being read is always open. */
  expandedTurnIds: string[];
  /** Bumped on every jump request so the stream can react to repeats. */
  jump: { targetId: string; seq: number } | null;

  setTurns: (turns: OutlineTurn[]) => void;
  setActive: (turnId: string | null, headingId: string | null) => void;
  toggleTurn: (id: string) => void;
  requestJump: (targetId: string) => void;
  /**
   * Marks the pending jump as handled. A jump must fire once: without this the
   * stream would re-scroll to the same target every time a new message
   * arrives, yanking the reader back to the turn they had clicked.
   */
  clearJump: () => void;
}

export const useOutlineStore = create<OutlineState>((set) => ({
  turns: [],
  activeTurnId: null,
  activeHeadingId: null,
  expandedTurnIds: [],
  jump: null,

  setTurns: (turns) => set({ turns }),
  setActive: (activeTurnId, activeHeadingId) => set({ activeTurnId, activeHeadingId }),
  toggleTurn: (id) =>
    set((state) => ({
      expandedTurnIds: state.expandedTurnIds.includes(id)
        ? state.expandedTurnIds.filter((x) => x !== id)
        : [...state.expandedTurnIds, id],
    })),
  requestJump: (targetId) =>
    set((state) => ({ jump: { targetId, seq: (state.jump?.seq ?? 0) + 1 } })),
  clearJump: () => set({ jump: null }),
}));
