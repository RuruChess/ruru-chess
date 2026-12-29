/**
 * Discreet Ruru Assistant floating dock (bottom-right near Friends, accessible WITH OR WITHOUT a 16+ account).
 * - Uses clean Lucide icons (never emoji) and dynamically offsets left of any open `ChatDock` friend windows.
 * - Supports live tool badges, clickable board-verified ⟨SAN⟩ moves, 1-click Confirmation Cards,
 *   and 1-click "Copy Verified Brief" (100% functional offline / without any API key!).
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Check, ClipboardCopy, FolderOpen, Loader2, Mic, Send, Settings as SettingsIcon, Square, Trash2, X } from 'lucide-react';
import type {
  AssistantChatMessage,
  AssistantPublicConfig,
  AssistantStepProgress,
  ConfirmationCard,
} from '../../core/assistant/types.ts';
import { parseSpokenMoves } from '../../core/assistant/voiceChess.ts';
import type { PersonalizedEndgameDrill } from '../../core/repertoire/endgames.ts';
import { api, onServerEvent, type DbInfo } from '../api.ts';
import { shortcutKey } from '../commands.ts';
import { L, language } from '../i18n.ts';
import { useSocial } from '../social/social.ts';
import { reportError, useApp } from '../store.ts';
import { isChatField, useAssistantStore } from './store.ts';
import { executeAssistantUiActions } from './uiActions.ts';
import { formatVoiceSeconds, useVoiceInput } from './useVoiceInput.ts';
import './assistant.css';

function renderMoveChips(
  segment: string,
  map: Map<string, string>,
  onPlayUci: ((uci: string) => void) | undefined,
  keyPrefix: string,
) {
  const parts = segment.split(/⟨([^⟩]+)⟩/);
  return parts.map((part, idx) => {
    if (idx % 2 === 0) return <Fragment key={`${keyPrefix}-t-${idx}`}>{part}</Fragment>;
    const uci = map.get(part.trim());
    if (uci && onPlayUci) {
      return (
        <button
          key={`${keyPrefix}-m-${idx}`}
          type="button"
          className="ra-move-chip"
          title={L('Παίξε στη σκακιέρα', 'Play on board')}
          onClick={() => onPlayUci(uci)}
        >
          {part}
        </button>
      );
    }
    return (
      <strong key={`${keyPrefix}-s-${idx}`} style={{ fontWeight: 600 }}>
        {part}
      </strong>
    );
  });
}

function renderTextWithMoveChips(
  text: string,
  verifiedMoves: Array<{ san: string; uci: string; from: number; to: number }> | undefined,
  onPlayUci?: (uci: string) => void,
) {
  const map = new Map((verifiedMoves ?? []).map((m) => [m.san, m.uci]));
  // The models write lists with "* "
  const boldSegments = text.replace(/^[*-] +/gm, '• ').split(/(\*\*[^*\n]+?\*\*)/g);
  return boldSegments.map((seg, i) => {
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return <strong key={`b-${i}`}>{renderMoveChips(seg.slice(2, -2), map, onPlayUci, `b-${i}`)}</strong>;
    }
    return <Fragment key={`p-${i}`}>{renderMoveChips(seg, map, onPlayUci, `p-${i}`)}</Fragment>;
  });
}

/** Nothing shows until the Assistant is switched on in Settings. */
export function AssistantDock() {
  const enabled = useAssistantStore((s) => s.enabled);
  useEffect(() => {
    const read = ({ config, ready }: { config: AssistantPublicConfig; ready: boolean }) => useAssistantStore.setState({ enabled: config.enabled, ready });
    const off = onServerEvent('assistantConfig', read);
    api.get<{ config: AssistantPublicConfig; ready: boolean }>('/api/assistant/config').then(read, reportError);
    return off;
  }, []);
  return enabled ? <Dock /> : null;
}

function Dock() {
  const open = useAssistantStore((s) => s.open);
  const messages = useAssistantStore((s) => s.messages);
  const board = useAssistantStore((s) => s.liveGame ?? s.board);
  const toggleDock = useAssistantStore((s) => s.toggleDock);
  const closeDock = useAssistantStore((s) => s.closeDock);
  const pushMessage = useAssistantStore((s) => s.pushMessage);
  const updateConfirmation = useAssistantStore((s) => s.updateConfirmation);
  const clearMessages = useAssistantStore((s) => s.clearMessages);
  const setStopVoiceFn = useAssistantStore((s) => s.setStopVoiceFn);
  const setChatListening = useAssistantStore((s) => s.setChatListening);
  const configVersion = useAssistantStore((s) => s.configVersion);

  const openSocialChats = useSocial((s) => s.chats);
  const openTab = useApp((s) => s.openTab);
  const refreshLibrary = useApp((s) => s.refreshLibrary);
  const toast = useApp((s) => s.toast);

  const [ready, setReady] = useState(false);
  const [canServerTranscribe, setCanServerTranscribe] = useState(false);
  const [whisperReady, setWhisperReady] = useState(false);
  const [whisperModel, setWhisperModel] = useState<string | null>(null);
  const [voiceAutoSend, setVoiceAutoSend] = useState(true);
  const [voiceLang, setVoiceLang] = useState<'el' | 'en'>(() => (language() === 'el' ? 'el' : 'en'));
  // 200 = Instant Moves (~0.2s live streaming), 2200 = natural speech, 3500 = long pause, 1200 = brisk
  const [voicePauseMs, setVoicePauseMs] = useState<number>(2200);
  const [cfg, setCfg] = useState<AssistantPublicConfig | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [liveSteps, setLiveSteps] = useState<AssistantStepProgress[]>([]);
  const [copyingBrief, setCopyingBrief] = useState(false);
  const [aiCommentToggle, setAiCommentToggle] = useState<Record<string, boolean>>({});
  const [confirmingIds, setConfirmingIds] = useState<Record<string, boolean>>({});
  const confirmingRef = useRef<Set<string>>(new Set());
  const busyRef = useRef(false);
  const reqIdRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const loadStatus = async () => {
    try {
      const r = await api.get<{
        config: AssistantPublicConfig;
        ready: boolean;
        canServerTranscribe?: boolean;
        whisperReady?: boolean;
        whisperModel?: string | null;
      }>('/api/assistant/config');
      setCfg(r.config);
      setReady(r.ready);
      setCanServerTranscribe(Boolean(r.canServerTranscribe));
      setWhisperReady(Boolean(r.whisperReady));
      setWhisperModel(r.whisperModel ?? null);
    } catch {
      setReady(false);
      setCanServerTranscribe(false);
      setWhisperReady(false);
      setWhisperModel(null);
    }
  };

  useEffect(() => {
    if (open || configVersion > 0) void loadStatus();
  }, [open, configVersion]);

  useEffect(() => {
    return onServerEvent(
      'assistantConfig',
      (payload: {
        config: AssistantPublicConfig;
        ready: boolean;
        canServerTranscribe?: boolean;
        whisperReady?: boolean;
        whisperModel?: string | null;
      }) => {
        if (!payload?.config) return;
        setCfg(payload.config);
        setReady(Boolean(payload.ready));
        setCanServerTranscribe(Boolean(payload.canServerTranscribe));
        setWhisperReady(Boolean(payload.whisperReady));
        setWhisperModel(payload.whisperModel ?? null);
      },
    );
  }, []);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages.length, busy]);

  // Dynamically offset left of any open `ChatDock` friend chats so they NEVER overlap!
  const rightOffset = useMemo(() => {
    if (!openSocialChats.length) return 14;
    const chatsWidth = openSocialChats.reduce((acc, c) => acc + (c.min ? 226 : 306), 0);
    return 18 + chatsWidth;
  }, [openSocialChats]);

  const sendPrompt = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || busyRef.current) return;
    setInput('');
    const liveState = useAssistantStore.getState();
    const liveBoard = liveState.liveGame ?? liveState.board;
    const userMsg: AssistantChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text,
      createdAt: Date.now(),
    };
    const history = liveState.messages.filter((m) => !m.id.startsWith('err_')).slice(-10).map((m) => ({ role: m.role, text: m.text, found: m.found }));
    pushMessage(userMsg);
    busyRef.current = true;
    setBusy(true);
    setLiveSteps([]);
    const reqId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    reqIdRef.current = reqId;

    try {
      const boardPayload = liveBoard
        ? {
            fen: liveBoard.fen,
            ...(liveBoard.pgn ? { pgn: liveBoard.pgn.slice(0, 6000) } : {}),
            ...(liveBoard.ply !== undefined ? { ply: liveBoard.ply, totalPlies: liveBoard.totalPlies } : {}),
            ...(liveBoard.lastMoveSan ? { lastMoveSan: liveBoard.lastMoveSan } : {}),
            ...(liveBoard.currentComment ? { currentComment: liveBoard.currentComment } : {}),
            ...(liveBoard.currentNags?.length ? { currentNags: liveBoard.currentNags } : {}),
            ...(liveBoard.white ? { white: liveBoard.white } : {}),
            ...(liveBoard.black ? { black: liveBoard.black } : {}),
            ...(liveBoard.event ? { event: liveBoard.event } : {}),
            ...(liveBoard.result ? { result: liveBoard.result } : {}),
            ...(liveBoard.orientation ? { orientation: liveBoard.orientation } : {}),
            ...(liveBoard.panes ? { panes: liveBoard.panes } : {}),
            ...(liveBoard.sourceDbId ? { sourceDbId: liveBoard.sourceDbId, sourceGameId: liveBoard.sourceGameId } : {}),
            eco: liveBoard.eco,
            openingName: liveBoard.openingName,
            tabId: liveBoard.tabId,
            ...(liveBoard.playing ? { playing: liveBoard.playing } : {}),
          }
        : undefined;
      const r = await api.post<{ reply: AssistantChatMessage }>('/api/assistant/chat', {
        requestId: reqId,
        message: text,
        history,
        lang: language(),
        ...(boardPayload ? { board: boardPayload } : {}),
      });
      if (r.reply.uiActions?.length) {
        executeAssistantUiActions(r.reply.uiActions);
      }
      pushMessage(r.reply);
    } catch (err) {
      const msg = (err as Error).message;
      if (!/Ακυρώθηκε|Aborted/i.test(msg)) {
        pushMessage({
          id: `err_${Date.now()}`,
          role: 'assistant',
          text: msg,
          createdAt: Date.now(),
        });
      }
    } finally {
      reqIdRef.current = null;
      busyRef.current = false;
      setBusy(false);
      setLiveSteps([]);
    }
  };

  const sendPromptRef = useRef<(rawText: string) => Promise<void>>(async () => {});
  sendPromptRef.current = sendPrompt;
  const voiceQueueRef = useRef<string[]>([]);
  const drainingVoiceRef = useRef(false);

  const drainVoiceQueue = useCallback(async () => {
    if (drainingVoiceRef.current) return;
    drainingVoiceRef.current = true;
    try {
      while (voiceQueueRef.current.length > 0) {
        const next = voiceQueueRef.current.shift()!;
        await sendPromptRef.current(next);
        // Yield briefly so BoardWindow flushes updated FEN into Assistant store before any next queued command
        await new Promise((res) => setTimeout(res, 50));
      }
    } finally {
      drainingVoiceRef.current = false;
    }
  }, []);

  const handleVoiceTranscript = useCallback(
    (transcript: string) => {
      const clean = transcript.trim();
      if (!clean) return;
      if (voiceAutoSend) {
        // 0ms client-side instant board execution for pure legal chess move sequences (no server roundtrip!)
        const { liveGame, board: openBoard } = useAssistantStore.getState();
        const liveBoard = liveGame ?? openBoard;
        if (liveBoard?.onExecuteAction && !busyRef.current && voiceQueueRef.current.length === 0) {
          const parsed = parseSpokenMoves(clean, liveBoard.fen);
          if (parsed && parsed.ucis.length > 0) {
            executeAssistantUiActions([{ kind: 'play_moves', ucis: parsed.ucis }]);
            const line = parsed.sans.join(' ');
            const now = Date.now();
            pushMessage({ id: `u_${now}`, role: 'user', text: line, createdAt: now });
            pushMessage({
              id: `fast_${now + 1}`,
              role: 'assistant',
              text: language() === 'el' ? (parsed.sans.length === 1 ? `Παίχτηκε: ${line}.` : `Παίχτηκαν: ${line}.`) : `Played: ${line}.`,
              createdAt: now + 1,
              tools: [{ name: 'board_play_moves', labelEl: 'Κινήσεις (άμεσα)', labelEn: 'Play moves (instant)', ok: true }],
            });
            return;
          }
        }
        voiceQueueRef.current.push(clean);
        void drainVoiceQueue();
      } else {
        setInput((prev) => (prev.trim() ? `${prev.trim()} ${clean}` : clean));
      }
    },
    [voiceAutoSend, drainVoiceQueue, pushMessage],
  );

  const handleVoiceNotice = useCallback(
    (message: string) => {
      toast(message, 'info');
    },
    [toast],
  );

  const handleVoiceError = useCallback(
    (message: string) => {
      toast(message, 'error');
    },
    [toast],
  );

  const voice = useVoiceInput({
    whisperReady,
    canServerTranscribe,
    voiceLang,
    pauseMs: voicePauseMs,
    instantMoves: voicePauseMs === 200,
    fen: board?.fen,
    onTranscript: handleVoiceTranscript,
    onNotice: handleVoiceNotice,
    onError: handleVoiceError,
  });

  // Subscribe to per-step live progress for multi-step assistant chains
  useEffect(() => {
    return onServerEvent('assistantStep', (ev: AssistantStepProgress) => {
      if (!ev || !reqIdRef.current || ev.requestId !== reqIdRef.current) return;
      setLiveSteps((prev) => {
        const idx = prev.findIndex((s) => s.step === ev.step);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = ev;
          return next;
        }
        return [...prev, ev];
      });
    });
  }, []);

  // Expose live voice shutoff so `board_controls({ stopVoice: true })` always turns off the mic hardware
  useEffect(() => {
    setStopVoiceFn(() => voice.cancel());
    return () => setStopVoiceFn(null);
  }, [setStopVoiceFn, voice.cancel]);

  const chatListening = voice.state !== 'idle';
  useEffect(() => {
    setChatListening(chatListening);
    return () => setChatListening(false);
  }, [chatListening, setChatListening]);

  // Alt+M in the chat field opens this microphone; everywhere else it opens the one for moves (voiceMoves.tsx)
  useEffect(() => {
    if (!open || !voice.available) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && shortcutKey(e) === 'm' && isChatField(document.activeElement)) {
        e.preventDefault();
        voice.toggle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, voice]);

  const cancelTurn = async () => {
    const id = reqIdRef.current;
    if (!id) return;
    try {
      await api.post(`/api/assistant/chat/${id}/cancel`, {});
    } catch {
      // ignore
    }
  };

  const copyBrief = async () => {
    if (copyingBrief) return;
    setCopyingBrief(true);
    try {
      const lang = language() === 'el' ? 'el' : 'en';
      const r = await api.post<{ fen: string; brief: string }>('/api/assistant/brief', {
        fen: board?.fen,
        openingName: board?.openingName,
        eco: board?.eco,
        lang,
      });
      await navigator.clipboard.writeText(r.brief);
      toast(L('Αντιγράφηκε το επαληθευμένο Brief στο πρόχειρο.', 'Verified Brief copied to clipboard.'), 'ok');
    } catch (err) {
      reportError(err);
    } finally {
      setCopyingBrief(false);
    }
  };

  const confirmCard = async (msgId: string, card: ConfirmationCard) => {
    if (confirmingRef.current.has(card.id) || card.status !== 'pending') return;
    confirmingRef.current.add(card.id);
    setConfirmingIds((p) => ({ ...p, [card.id]: true }));
    try {
      const lang = language() === 'el' ? 'el' : 'en';
      const payload = { ...card.payload };
      if (card.kind === 'save_repertoire_to_db') {
        payload.withAiComments = aiCommentToggle[card.id] ?? Boolean(card.payload.withAiComments);
      }
      const r = await api.post<{
        ok: boolean;
        entry?: DbInfo;
        games?: number;
        appliedNotes?: number;
        drill?: Record<string, unknown>;
        dbId?: string;
        dbName?: string;
        deletedDatabase?: boolean;
        removed?: number;
        translatedGames?: number;
        translatedComments?: number;
        tournamentId?: string;
        name?: string;
      }>('/api/assistant/confirm', {
        kind: card.kind,
        payload,
        lang,
      });
      if (card.kind === 'save_repertoire_to_db' && r.entry) {
        await refreshLibrary();
        const notesSuffix = r.appliedNotes ? ` (+${r.appliedNotes} ${L('επαληθευμένα σχόλια AI', 'verified AI notes')})` : '';
        updateConfirmation(msgId, card.id, {
          status: 'confirmed',
          resultMessage: `${L('Αποθηκεύτηκε:', 'Saved:')} ${r.entry.name}${notesSuffix}`,
          openedDb: { id: r.entry.id, name: r.entry.name },
        });
        toast(`${L('Αποθηκεύτηκε το ρεπερτόριο:', 'Saved repertoire:')} ${r.entry.name}`, 'ok');
      } else if (card.kind === 'open_endgame_drill') {
        const src = card.payload.source as PersonalizedEndgameDrill['source'] | undefined;
        const drill: PersonalizedEndgameDrill = {
          id: `drill_${Date.now()}`,
          cat: (card.payload.cat as PersonalizedEndgameDrill['cat']) ?? 'rook',
          fen: String(card.payload.fen ?? ''),
          goal: card.payload.goal === 'win' ? 'win' : 'draw',
          level: 2,
          title: {
            el: String(card.payload.titleEl ?? card.payload.title ?? 'Φινάλε'),
            en: String(card.payload.titleEn ?? card.payload.title ?? 'Endgame'),
          },
          idea: {
            el: String(card.payload.ideaEl ?? card.summaryEl),
            en: String(card.payload.ideaEn ?? card.summaryEn),
          },
          source: src ?? { kind: 'game', white: '', black: '', event: 'My Games', year: new Date().getFullYear(), result: '*' },
          eval: typeof card.payload.eval === 'number' ? card.payload.eval : 0,
          pv: Array.isArray(card.payload.pv) ? (card.payload.pv as string[]) : [],
        };
        executeAssistantUiActions([{ kind: 'open_drill', drill }]);
        updateConfirmation(msgId, card.id, {
          status: 'confirmed',
          resultMessage: L('Άνοιξε στο «Παίξε τη θέση».', 'Opened in "Play it out".'),
        });
      } else if (card.kind === 'save_active_game') {
        const activeBoard = useAssistantStore.getState().board;
        if (activeBoard?.onSaveGame) {
          const outcome = await activeBoard.onSaveGame();
          updateConfirmation(msgId, card.id, {
            status: outcome === 'failed' ? 'error' : 'confirmed',
            resultMessage:
              outcome === 'saved' ? L('Αποθηκεύτηκε', 'Saved') : outcome === 'asking' ? L('Διάλεξε πού θα αποθηκευτεί.', 'Choose where to save it.') : L('Δεν αποθηκεύτηκε. Ξαναδοκίμασε.', 'It was not saved. Try again.'),
          });
        } else {
          updateConfirmation(msgId, card.id, {
            status: 'error',
            resultMessage: L('Δεν υπάρχει ανοιχτή σκακιέρα για αποθήκευση.', 'No active board open to save.'),
          });
        }
      } else if (card.kind === 'create_private_tournament') {
        const tourName = String(r.name ?? card.payload.name ?? '');
        executeAssistantUiActions([{ kind: 'open_app_tab', tab: 'tournaments' }]);
        updateConfirmation(msgId, card.id, {
          status: 'confirmed',
          resultMessage: `${L('Δημιουργήθηκε το τουρνουά:', 'Created tournament:')} ${tourName}`,
        });
        toast(`${L('Δημιουργήθηκε το τουρνουά:', 'Created tournament:')} ${tourName}`, 'ok');
      } else if (card.kind === 'translate_database_comments') {
        await refreshLibrary();
        const dbIdStr = String(card.payload.dbId ?? r.dbId ?? '');
        const dbNameStr = String(card.payload.dbName ?? '');
        updateConfirmation(msgId, card.id, {
          status: 'confirmed',
          resultMessage: `${L('Μεταφράστηκαν', 'Translated')} ${r.translatedComments ?? 0} ${L('σχόλια σε', 'comments across')} ${r.translatedGames ?? 0} ${L('ενότητες', 'entries')}`,
          ...(dbIdStr ? { openedDb: { id: dbIdStr, name: dbNameStr || 'Book' } } : {}),
        });
        toast(`${L('Ολοκληρώθηκε η μετάφραση:', 'Translation complete:')} ${dbNameStr}`, 'ok');
      } else if (card.kind === 'create_database' && r.entry) {
        await refreshLibrary();
        updateConfirmation(msgId, card.id, {
          status: 'confirmed',
          resultMessage: `${L('Δημιουργήθηκε η βάση:', 'Created database:')} ${r.entry.name}`,
          openedDb: { id: r.entry.id, name: r.entry.name },
        });
        toast(`${L('Δημιουργήθηκε η βάση:', 'Created database:')} ${r.entry.name}`, 'ok');
      } else if (card.kind === 'rename_database' && r.entry) {
        await refreshLibrary();
        updateConfirmation(msgId, card.id, {
          status: 'confirmed',
          resultMessage: `${L('Μετονομάστηκε σε:', 'Renamed to:')} ${r.entry.name}`,
          openedDb: { id: r.entry.id, name: r.entry.name },
        });
        toast(`${L('Μετονομάστηκε σε:', 'Renamed to:')} ${r.entry.name}`, 'ok');
      } else if (card.kind === 'delete_database_or_games') {
        await refreshLibrary();
        const msg = r.deletedDatabase
          ? `${L('Διαγράφηκε η βάση:', 'Deleted database:')} ${r.dbName || String(card.payload.dbName ?? '')}`
          : `${L('Διαγράφηκαν παρτίδες:', 'Deleted games:')} ${r.removed ?? 0}`;
        updateConfirmation(msgId, card.id, { status: 'confirmed', resultMessage: msg });
        toast(msg, 'ok');
      }
    } catch (err) {
      updateConfirmation(msgId, card.id, { status: 'error', resultMessage: (err as Error).message });
      reportError(err);
    } finally {
      confirmingRef.current.delete(card.id);
      setConfirmingIds((p) => {
        const next = { ...p };
        delete next[card.id];
        return next;
      });
    }
  };

  const openAiSettings = () => {
    openTab({ id: 'settings', kind: 'settings', title: L('Ρυθμίσεις', 'Settings') });
  };

  return (
    <div className="ra-dock-root" style={{ right: rightOffset }}>
      {open && (
        <section className="ra-panel" aria-label="Ruru Assistant">
          <header className="ra-head">
            <div className="ra-head-left">
              <Bot size={16} aria-hidden />
              <span>Ruru Assistant</span>
              {board?.fen && (
                <span className="ra-ctx-pill" title={board.openingName || board.fen}>
                  {board.eco || L('Θέση', 'Board')}
                </span>
              )}
            </div>
            <div className="ra-head-actions">
              {messages.length > 0 && (
                <button type="button" title={L('Καθαρισμός συνομιλίας', 'Clear chat')} onClick={clearMessages}>
                  <Trash2 size={14} />
                </button>
              )}
              <button type="button" title={L('Ρυθμίσεις Βοηθού AI', 'AI Assistant Settings')} onClick={openAiSettings}>
                <SettingsIcon size={14} />
              </button>
              <button type="button" title={L('Κλείσιμο', 'Close')} onClick={closeDock}>
                <X size={15} />
              </button>
            </div>
          </header>

          <div className="ra-messages" ref={listRef}>
            {messages.length === 0 && (
              <div className="ra-empty">
                {!ready && (
                  <div className="ra-setup-banner">
                    <span>
                      {L(
                        'Σύνδεσε προαιρετικά το δικό σου API key (π.χ. δωρεάν Gemini) ή τοπικό Ollama στις Ρυθμίσεις, ή αντέγραψε άμεσα το επαληθευμένο Brief της θέσης χωρίς κλειδί.',
                        'Optionally connect your own API key (such as free Gemini) or local Ollama in Settings, or copy the verified position Brief right away without any key.',
                      )}
                    </span>
                    <div className="ra-setup-banner-actions">
                      <button type="button" className="primary" onClick={openAiSettings}>
                        {L('Ρυθμίσεις Βοηθού AI', 'AI Assistant Settings')}
                      </button>
                      <button type="button" disabled={copyingBrief} onClick={() => void copyBrief()}>
                        <ClipboardCopy size={13} aria-hidden />
                        {L('Αντιγραφή Brief', 'Copy Brief')}
                      </button>
                    </div>
                  </div>
                )}
                <div className="ra-starters">
                  <button
                    type="button"
                    className="ra-starter-btn"
                    disabled={!ready || busy}
                    onClick={() => void sendPrompt(L('Εξήγησε τα κύρια πλάνα και τις κρίσιμες κινήσεις αυτής της θέσης.', 'Explain the main plans and critical moves in this position.'))}
                  >
                    {L('Εξήγησε τα κύρια πλάνα αυτής της θέσης', 'Explain the main plans in this position')}
                  </button>
                  <button
                    type="button"
                    className="ra-starter-btn"
                    disabled={!ready || busy}
                    onClick={() => void sendPrompt(L('Φτιάξε μου ρεπερτόριο Cozio για 1900 Elo με τα μαύρα.', 'Build a Cozio repertoire for 1900 Elo as Black.'))}
                  >
                    {L('Χτίσε ρεπερτόριο Cozio για 1900 Elo', 'Build a Cozio repertoire for 1900 Elo')}
                  </button>
                  <button
                    type="button"
                    className="ra-starter-btn"
                    disabled={!ready || busy}
                    onClick={() => void sendPrompt(L('Βρες τα αδύναμα φινάλε από τις παρτίδες μου και δώσε μου ασκήσεις.', 'Find my weak endgames from My Games and give me drills.'))}
                  >
                    {L('Βρες τα αδύναμα φινάλε από τις παρτίδες μου', 'Find weak endgames from My Games')}
                  </button>
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={`ra-msg ${m.role}`}>
                {m.tools && m.tools.length > 0 && (
                  <div className="ra-tools">
                    {m.tools.map((t, idx) => (
                      <span key={`${t.name}-${idx}`} className={`ra-tool-badge${t.ok ? ' ok' : ''}`}>
                        {t.ok && <Check size={10} aria-hidden />}
                        {m.tools!.length > 1 ? `${idx + 1}. ` : ''}
                        {L(t.labelEl, t.labelEn)}
                      </span>
                    ))}
                  </div>
                )}
                <div>{renderTextWithMoveChips(m.text, m.verifiedMoves, board?.onPlayUci)}</div>
                {m.warning && <div className="ra-warn">{m.warning}</div>}
                {m.confirmations?.map((card) => {
                  const isConfirming = Boolean(confirmingIds[card.id]);
                  const wantsAiComments = aiCommentToggle[card.id] ?? Boolean(card.payload.withAiComments);
                  return (
                    <div key={card.id} className="ra-card">
                      <div className="ra-card-title">{L(card.titleEl, card.titleEn)}</div>
                      <div className="ra-card-sub">{L(card.summaryEl, card.summaryEn)}</div>
                      {card.kind === 'save_repertoire_to_db' && card.status === 'pending' && ready && (
                        <label className="ra-card-opt">
                          <input
                            type="checkbox"
                            disabled={isConfirming}
                            checked={wantsAiComments}
                            onChange={(e) => setAiCommentToggle((p) => ({ ...p, [card.id]: e.target.checked }))}
                          />
                          <span>{L('Πρόσθεσε επαληθευμένα AI σχόλια προπονητή', 'Add verified AI coach comments')}</span>
                        </label>
                      )}
                      {card.status === 'pending' ? (
                        <div className="ra-card-actions">
                          <button
                            type="button"
                            className="primary"
                            disabled={isConfirming}
                            onClick={() => void confirmCard(m.id, card)}
                          >
                            {isConfirming && <Loader2 size={13} className="ra-spin" aria-hidden />}
                            {isConfirming
                              ? card.kind === 'save_repertoire_to_db'
                                ? wantsAiComments
                                  ? L('Αποθήκευση & AI σχόλια…', 'Saving & AI comments…')
                                  : L('Αποθήκευση…', 'Saving…')
                                : card.kind === 'translate_database_comments'
                                  ? L('Μετάφραση…', 'Translating…')
                                  : card.kind === 'create_database' || card.kind === 'rename_database' || card.kind === 'delete_database_or_games'
                                    ? L('Εκτέλεση…', 'Working…')
                                    : L('Άνοιγμα…', 'Opening…')
                              : L('Επιβεβαίωση', 'Confirm')}
                          </button>
                          <button
                            type="button"
                            disabled={isConfirming}
                            onClick={() => updateConfirmation(m.id, card.id, { status: 'cancelled' })}
                          >
                            {L('Άκυρο', 'Cancel')}
                          </button>
                        </div>
                      ) : (
                        <div className="ra-card-done-row">
                          <div className="ra-card-status">
                            {card.resultMessage ||
                              (card.status === 'cancelled' ? L('Ακυρώθηκε.', 'Cancelled.') : L('Ολοκληρώθηκε.', 'Completed.'))}
                          </div>
                          {card.openedDb && (
                            <button
                              type="button"
                              className="ra-brief-btn"
                              onClick={() =>
                                executeAssistantUiActions([{ kind: 'open_db_tab', dbId: card.openedDb!.id, title: card.openedDb!.name }])
                              }
                            >
                              <FolderOpen size={12} aria-hidden />
                              {L('Άνοιγμα', 'Open')}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}

            {busy && (
              <div className="ra-msg assistant">
                {liveSteps.length > 0 ? (
                  <div className="ra-tools" role="status" aria-live="polite">
                    {liveSteps.map((s) => (
                      <span key={s.step} className={`ra-tool-badge${s.status === 'ok' ? ' ok' : ''}`}>
                        {s.status === 'running' ? (
                          <Loader2 size={10} className="ra-spin" aria-hidden />
                        ) : s.status === 'ok' ? (
                          <Check size={10} aria-hidden />
                        ) : (
                          <X size={10} aria-hidden />
                        )}
                        {s.step}. {L(s.labelEl, s.labelEn)}
                        {s.summary && ` ${s.summary}`}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="muted">{L('Εκτέλεση βημάτων…', 'Working on your request…')}</span>
                )}
              </div>
            )}
          </div>

          <footer className="ra-foot">
            <form
              className="ra-foot-row"
              onSubmit={(e) => {
                e.preventDefault();
                void sendPrompt(input);
              }}
            >
              <input
                type="text"
                value={voice.interimText ? voice.interimText : input}
                disabled={busy && !voice.active}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  voice.state === 'speaking'
                    ? L('Σε ακούω… (κάνει παύση αυτόματα μόλις τελειώσεις)', 'Hearing you… (auto-executes when you pause)')
                    : voice.state === 'listening'
                      ? L('Ζωντανή φωνή ενεργή… μίλα ή πες «κλείσε το μικρόφωνο»', 'Live voice active… speak or say "stop listening"')
                      : voice.state === 'transcribing'
                        ? L('Απομαγνητοφώνηση φωνής…', 'Transcribing voice…')
                        : ready
                          ? L('Γράψε ή μίλα (Alt+M) για κινήσεις, βάση, φινάλε…', 'Type or speak (Alt+M) moves, DB, endgames…')
                          : L('Γράψε κινήσεις (π.χ. e4 e5 Nf3) ή ρύθμισε AI key…', 'Type moves (e.g. e4 e5 Nf3) or configure an AI key…')
                }
              />
              {voice.available && (
                <button
                  type="button"
                  className={`ra-mic-btn${voice.state === 'speaking' ? ' is-speak' : voice.state === 'listening' ? ' is-rec' : ''}`}
                  disabled={voice.state === 'transcribing'}
                  onClick={voice.toggle}
                  title={
                    voice.active
                      ? L('Κλείσιμο ζωντανής φωνής (Alt+M)', 'Stop live voice (Alt+M)')
                      : L('Ζωντανή φωνή hands-free (Alt+M)', 'Hands-free live voice (Alt+M)')
                  }
                  aria-label={L('Μικρόφωνο', 'Microphone')}
                >
                  {voice.state === 'transcribing' ? (
                    <Loader2 size={14} className="ra-spin" />
                  ) : voice.active ? (
                    <>
                      <Square size={11} />
                      <span className="ra-mic-sec">{formatVoiceSeconds(voice.seconds)}</span>
                    </>
                  ) : (
                    <Mic size={14} />
                  )}
                </button>
              )}
              {busy ? (
                <button type="button" title={L('Διακοπή', 'Stop')} onClick={() => void cancelTurn()}>
                  <Square size={14} />
                </button>
              ) : (
                <button
                  type="submit"
                  className="primary"
                  disabled={!input.trim()}
                  title={L('Αποστολή', 'Send')}
                >
                  <Send size={14} />
                </button>
              )}
            </form>
            <div className="ra-foot-sub">
              <div className="ra-foot-left">
                <button type="button" className="ra-brief-btn" disabled={copyingBrief} onClick={() => void copyBrief()}>
                  <ClipboardCopy size={12} aria-hidden />
                  {L('Αντιγραφή Brief', 'Copy Brief')}
                </button>
                {voice.available && (
                  <>
                    <label className="ra-voice-opt" title={L('Αυτόματη αποστολή μόλις τελειώσεις να μιλάς', 'Auto-send immediately when you stop speaking')}>
                      <input
                        type="checkbox"
                        checked={voiceAutoSend}
                        onChange={(e) => setVoiceAutoSend(e.target.checked)}
                      />
                      <span>{L('Αυτόματη φωνή', 'Auto voice')}</span>
                    </label>
                    <button
                      type="button"
                      className="ra-lang-pill"
                      onClick={() => {
                        const next = voiceLang === 'el' ? 'en' : 'el';
                        if (voice.active) voice.stop();
                        setVoiceLang(next);
                      }}
                      title={L('Γλώσσα αναγνώρισης φωνής (EL / EN)', 'Voice recognition language (EL / EN)')}
                    >
                      {voiceLang.toUpperCase()}
                    </button>
                    <button
                      type="button"
                      className={`ra-lang-pill${voicePauseMs === 200 ? ' active' : ''}`}
                      onClick={() => {
                        const next = voicePauseMs === 2200 ? 200 : voicePauseMs === 200 ? 3500 : voicePauseMs === 3500 ? 1200 : 2200;
                        const wasActive = voice.active;
                        if (wasActive && (voicePauseMs === 200 || next === 200)) voice.cancel();
                        setVoicePauseMs(next);
                      }}
                      title={L(
                        'Ταχύτητα φωνής (κλικ για εναλλαγή: 2.2s φυσική ομιλία, 0.2s άμεσες κινήσεις, 3.5s μεγάλη παύση, 1.2s γρήγορη)',
                        'Voice speed (click to cycle: 2.2s natural speech, 0.2s instant moves, 3.5s long pause, 1.2s fast)',
                      )}
                    >
                      {voicePauseMs === 200 ? '0.2s' : `${(voicePauseMs / 1000).toFixed(1)}s`}
                    </button>
                  </>
                )}
              </div>
              <span title={whisperReady ? `Local Whisper (${whisperModel ?? 'small'})` : undefined}>
                {whisperReady ? `Whisper · ` : ''}
                {ready && cfg ? `${cfg.provider} · ${cfg.model}` : L('Offline / Χωρίς κλειδί', 'Offline / No key')}
              </span>
            </div>
          </footer>
        </section>
      )}

      <button
        type="button"
        className={`ra-launcher${open ? ' active' : ''}`}
        onClick={toggleDock}
        aria-expanded={open}
        title={L('Άνοιγμα Ruru Assistant', 'Open Ruru Assistant')}
      >
        <Bot size={16} aria-hidden />
        <span>Ruru Assistant</span>
      </button>
    </div>
  );
}
