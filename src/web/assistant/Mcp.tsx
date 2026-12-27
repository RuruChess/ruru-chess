/**
 * The connection for AI programs on this computer (server: assistant/mcp.ts): its settings and, in every window, the
 * question about a change that such a program asks for.
 */
import { useEffect, useState } from 'react';
import { Copy, RefreshCw } from 'lucide-react';
import type { AssistantUiAction, ConfirmationCard, McpInfo } from '../../core/assistant/types.ts';
import { api, onServerEvent } from '../api.ts';
import { Dialog } from '../components/ui.tsx';
import { L } from '../i18n.ts';
import { reportError, useApp } from '../store.ts';
import { useAssistantStore } from './store.ts';
import { executeAssistantUiActions } from './uiActions.ts';
import './assistant.css';

export function McpHost() {
  const [asking, setAsking] = useState<ConfirmationCard | null>(null);
  useEffect(() => {
    let leftAt = 0;
    const left = () => {
      leftAt = Date.now();
    };
    window.addEventListener('blur', left);
    const offs = [
      onServerEvent('mcpAsk', setAsking),
      onServerEvent('mcpUiActions', ({ actions }: { actions?: AssistantUiAction[] }) => {
        if (Array.isArray(actions) && actions.length) executeAssistantUiActions(actions);
      }),
      // which board is open? The server takes the window that the user looked at last
      onServerEvent('mcpBoard', ({ id }: { id: string }) => {
        const at = document.hasFocus() ? Date.now() : leftAt;
        void api.post('/api/assistant/mcp/board', { id, at, board: useAssistantStore.getState().board });
      }),
      () => window.removeEventListener('blur', left),
    ];
    api.get<McpInfo>('/api/assistant/mcp').then((info) => setAsking(info.asking), reportError);
    return () => offs.forEach((off) => off());
  }, []);
  if (!asking) return null;

  const answer = (allow: boolean) => {
    setAsking(null);
    api.post('/api/assistant/mcp/answer', { id: asking.id, allow }).catch(reportError);
  };
  const what =
    asking.kind === 'create_database'
      ? L('Νέα βάση', 'New database')
      : asking.kind === 'rename_database'
        ? L('Μετονομασία βάσης', 'Rename database')
        : asking.kind === 'mcp_ui_action'
          ? L(asking.titleEl, asking.titleEn)
          : L('Αποθήκευση ρεπερτορίου', 'Save repertoire');
  return (
    <Dialog
      title={L('Ένα πρόγραμμα AI ζητάει άδεια', 'An AI program asks for permission')}
      onClose={() => answer(false)}
      width={440}
      footer={
        <>
          <button onClick={() => answer(false)}>{L('Όχι', 'No')}</button>
          <button className="primary" onClick={() => answer(true)}>
            {L('Επιτρέπω', 'Allow')}
          </button>
        </>
      }
    >
      <strong>{what}</strong>
      <div style={{ overflowWrap: 'anywhere' }}>{L(asking.summaryEl, asking.summaryEn)}</div>
    </Dialog>
  );
}

export function McpSettings() {
  const toast = useApp((s) => s.toast);
  const [info, setInfo] = useState<McpInfo | null>(null);
  useEffect(() => {
    api.get<McpInfo>('/api/assistant/mcp').then(setInfo, reportError);
  }, []);
  if (!info) return null;

  const save = (change: { enabled?: boolean; newKey?: true }) => api.post<McpInfo>('/api/assistant/mcp', change).then(setInfo, reportError);
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast(L('Αντιγράφηκε', 'Copied'), 'ok'), reportError);
  const { command } = info;
  return (
    <div className="ras-whisper-card">
      <label className="check">
        <input type="checkbox" checked={info.enabled} onChange={(e) => void save({ enabled: e.target.checked })} />
        <strong>{L('Σύνδεση με άλλα προγράμματα AI (MCP)', 'Connect other AI programs (MCP)')}</strong>
      </label>
      <p className="muted small" style={{ margin: 0 }}>
        {L(
          'Ένα πρόγραμμα AI σε αυτόν τον υπολογιστή (όπως το Claude ή το Cursor) μπορεί να ψάχνει στις βάσεις σου, να ρωτάει τις μηχανές και να βλέπει την ανοιχτή σκακιέρα, όσο το Ruru είναι ανοιχτό. Μόνο διαβάζει: για κάθε αλλαγή σε ρωτάει εδώ. Ό,τι διαβάζει μπορεί να σταλεί στην εταιρεία που το φτιάχνει.',
          'An AI program on this computer (such as Claude or Cursor) can search your databases, ask the engines and see the open board while Ruru is open. It only reads: for any change it asks you here. What it reads may be sent to the company that makes it.',
        )}
      </p>
      {info.enabled && (
        <>
          {command && (
            <div className="ras-row">
              <button onClick={() => void copy(JSON.stringify({ mcpServers: { 'ruru-chess': command } }, null, 2))}>
                <Copy size={14} aria-hidden /> {L('Αντιγραφή ρυθμίσεων', 'Copy settings')}
              </button>
              <span className="muted small">
                {L('Επικόλλησέ τες στις ρυθμίσεις MCP του προγράμματος (JSON).', 'Paste them into the MCP settings of the program (JSON).')}
              </span>
            </div>
          )}
          <div className="ras-row">
            <button onClick={() => void copy(info.url)}>
              <Copy size={14} aria-hidden /> {L('Αντιγραφή διεύθυνσης', 'Copy address')}
            </button>
            <button onClick={() => void copy(info.key)}>
              <Copy size={14} aria-hidden /> {L('Αντιγραφή κλειδιού', 'Copy key')}
            </button>
            <button
              title={L('Όσα προγράμματα έχουν το παλιό κλειδί αποσυνδέονται.', 'Programs that have the old key are disconnected.')}
              onClick={() => void save({ newKey: true })}
            >
              <RefreshCw size={14} aria-hidden /> {L('Νέο κλειδί', 'New key')}
            </button>
            <span className="muted small">
              {L('Για προγράμματα που συνδέονται με διεύθυνση και κλειδί (Bearer).', 'For programs that connect with an address and a key (Bearer).')}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
