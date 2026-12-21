/**
 * Lightweight Zustand state for Ruru Assistant UI (completely isolated from main app store & social store).
 */
import { create } from 'zustand';
import type { AssistantChatMessage, AssistantUiAction, ChatBoardContext } from '../../core/assistant/types.ts';
import type { PersonalizedEndgameDrill } from '../../core/repertoire/endgames.ts';

export interface ActiveBoardBridge extends ChatBoardContext {
  onPlayUci?: (uci: string) => void;
  onExecuteAction?: (action: AssistantUiAction) => void;
  onSaveGame?: () => void;
}

interface AssistantUiState {
  open: boolean;
  messages: AssistantChatMessage[];
  board: ActiveBoardBridge | null;
  pendingBoardActions: AssistantUiAction[];
  pendingDrill: PersonalizedEndgameDrill | null;
  configVersion: number;
  openDock: (board?: ActiveBoardBridge | null) => void;
  closeDock: () => void;
  toggleDock: () => void;
  setBoard: (board: ActiveBoardBridge | null) => void;
  enqueueBoardActions: (actions: AssistantUiAction[]) => void;
  consumeBoardActions: () => AssistantUiAction[];
  pushMessage: (m: AssistantChatMessage) => void;
  updateConfirmation: (
    msgId: string,
    cardId: string,
    patch: {
      status: 'pending' | 'confirmed' | 'cancelled' | 'error';
      resultMessage?: string;
      openedDb?: { id: string; name: string };
    },
  ) => void;
  clearMessages: () => void;
  setPendingDrill: (drill: PersonalizedEndgameDrill | null) => void;
  bumpConfig: () => void;
}

export const useAssistantStore = create<AssistantUiState>((set, get) => ({
  open: false,
  messages: [],
  board: null,
  pendingBoardActions: [],
  pendingDrill: null,
  configVersion: 0,
  openDock: (board) => set((s) => ({ open: true, ...(board !== undefined ? { board } : { board: s.board }) })),
  closeDock: () => set({ open: false }),
  toggleDock: () => set((s) => ({ open: !s.open })),
  setBoard: (board) => set({ board }),
  enqueueBoardActions: (actions) => set((s) => ({ pendingBoardActions: [...s.pendingBoardActions, ...actions] })),
  consumeBoardActions: () => {
    const items = get().pendingBoardActions;
    if (items.length) set({ pendingBoardActions: [] });
    return items;
  },
  pushMessage: (m) => set((s) => ({ messages: [...s.messages, m] })),
  updateConfirmation: (msgId, cardId, patch) =>
    set((s) => ({
      messages: s.messages.map((msg) =>
        msg.id !== msgId || !msg.confirmations
          ? msg
          : {
              ...msg,
              confirmations: msg.confirmations.map((c) => (c.id === cardId ? { ...c, ...patch } : c)),
            },
      ),
    })),
  clearMessages: () => set({ messages: [] }),
  setPendingDrill: (pendingDrill) => set({ pendingDrill }),
  bumpConfig: () => set((s) => ({ configVersion: s.configVersion + 1 })),
}));
