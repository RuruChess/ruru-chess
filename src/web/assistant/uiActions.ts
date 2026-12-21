/**
 * Client-side executor for verified `AssistantUiAction` payloads emitted by Ruru Assistant tools.
 * Handles both top-level app navigation (`useApp`) and live board mutations (`BoardWindow` bridge),
 * automatically opening a fresh board tab and queueing actions if no board tab is currently active.
 */
import type { AssistantAppTab, AssistantUiAction } from '../../core/assistant/types.ts';
import { L } from '../i18n.ts';
import { newTabId, useApp, type Tab } from '../store.ts';
import { useAssistantStore } from './store.ts';

function openSectionTab(tab: AssistantAppTab, opts?: { fen?: string; pgn?: string; engine?: boolean; title?: string }): void {
  const app = useApp.getState();
  if (tab === 'new_board') {
    app.openTab({
      id: newTabId('game'),
      kind: 'game',
      title: opts?.title || L('Σκακιέρα', 'Board'),
      ...(opts?.fen ? { fen: opts.fen } : {}),
      ...(opts?.pgn ? { pgn: opts.pgn } : {}),
      ...(opts?.engine ? { engine: true } : {}),
    });
    return;
  }
  if (tab === 'settings') {
    app.openTab({ id: 'settings', kind: 'settings', title: L('Ρυθμίσεις', 'Settings') });
    return;
  }
  const existing = app.tabs.find((t) => t.id === tab || t.kind === tab);
  if (existing) {
    app.activate(existing.id);
    return;
  }
  const fallback: Tab = { id: tab, kind: tab, title: tab } as Tab;
  app.openTab(fallback);
}

/**
 * Execute an ordered list of verified UI actions returned by Ruru Assistant.
 * Non-board actions run immediately; board actions run on the active board bridge or open a new board tab and queue cleanly.
 */
export function executeAssistantUiActions(actions: readonly AssistantUiAction[]): void {
  if (!actions.length) return;
  const store = useAssistantStore.getState();
  const app = useApp.getState();
  let openedNewBoard = false;

  for (const action of actions) {
    if (action.kind === 'open_app_tab') {
      openSectionTab(action.tab, { fen: action.fen, pgn: action.pgn, engine: action.engine, title: action.title });
      if (action.tab === 'new_board') openedNewBoard = true;
      continue;
    }

    if (action.kind === 'load_game' && action.newTab) {
      app.openTab({
        id: newTabId('game'),
        kind: 'game',
        title: action.title || L('Σκακιέρα', 'Board'),
        ...(action.fen ? { fen: action.fen } : {}),
        ...(action.pgn ? { pgn: action.pgn } : {}),
        ...(action.orientation ? { orientation: action.orientation } : {}),
      });
      openedNewBoard = true;
      continue;
    }

    const activeBoard = useAssistantStore.getState().board;
    if (!openedNewBoard && activeBoard?.onExecuteAction) {
      // Ensure the active board tab is focused if it's inside this window
      if (activeBoard.tabId && app.tabs.some((t) => t.id === activeBoard.tabId)) {
        app.activate(activeBoard.tabId);
      }
      activeBoard.onExecuteAction(action);
    } else {
      store.enqueueBoardActions([action]);
      if (!openedNewBoard) {
        openSectionTab('new_board');
        openedNewBoard = true;
      }
    }
  }
}
