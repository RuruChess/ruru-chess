/**
 * Interactive Chess eBook Reader (3-column layout, Phase 4).
 * Renders an entire imported book (origin === 'book') in BookOrder:
 * - Left column: searchable Table of Contents with FileText / BookOpen / Puzzle icons & per-book reading bookmark.
 * - Center column: interactive chessboard (auto-hidden on pure text chapters) with step controls, flip, and
 *   interactive Exercise Mode (hides solution until solved on the board or "Show solution").
 * - Right column: clean book-page typography with embedded clickable mainline & variation moves, Prev/Next chapter,
 *   and optional 1-click AI Translation (move-tree integrity guarded).
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  FileText,
  FlipVertical2,
  Languages,
  Loader2,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  RotateCcw,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import { Position, START_FEN, moveFrom, movePromo, moveTo } from '../../core/chess.ts';
import type { Game, GameNode } from '../../core/game.ts';
import { APP_LANGS, type AppLang } from '../../core/lang.ts';
import { nagSymbol } from '../../core/nag.ts';
import { parseGames, writeGame } from '../../core/pgn.ts';
import { api, onServerEvent } from '../api.ts';
import { useAssistantStore } from '../assistant/store.ts';
import { Board } from '../components/Board.tsx';
import { displaySan, type NotationStyle } from '../components/Notation.tsx';
import { L, fmtNum, language } from '../i18n.ts';
import { newTabId, reportError, useApp } from '../store.ts';
import './books.css';

export interface BookTocItem {
  id: number;
  order: number;
  chapter: string;
  title: string;
  subtitle: string;
  kind: 'text' | 'game' | 'exercise';
  plies: number;
  hasFen: boolean;
  isExercise: boolean;
  solved: boolean;
  white: string;
  black: string;
  event: string;
  round: string;
}

const bookmarkKey = (dbId: string) => `kb.bookReaderPos:${dbId}`;

function loadBookmark(dbId: string): number | null {
  try {
    const n = Number(localStorage.getItem(bookmarkKey(dbId)));
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function saveBookmark(dbId: string, gameId: number): void {
  try {
    localStorage.setItem(bookmarkKey(dbId), String(gameId));
  } catch {
    // ignore storage quota errors
  }
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function BookReaderPane({
  dbId,
  style,
  refreshToken = 0,
  onGameSaved,
  onDatabaseUpdated,
}: {
  dbId: string;
  style: NotationStyle;
  refreshToken?: number;
  onGameSaved?: () => void;
  onDatabaseUpdated?: () => void;
}) {
  const settings = useApp((s) => s.settings);
  const openTab = useApp((s) => s.openTab);
  const toast = useApp((s) => s.toast);
  const configVersion = useAssistantStore((s) => s.configVersion);

  const [toc, setToc] = useState<BookTocItem[]>([]);
  const [tocOpen, setTocOpen] = useState(true);
  const [bookTitle, setBookTitle] = useState('');
  const [loadingToc, setLoadingToc] = useState(true);
  const [filter, setFilter] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'text' | 'game' | 'exercise'>('all');
  const [activeId, setActiveId] = useState<number | null>(null);

  const [game, setGame] = useState<Game | null>(null);
  const [loadingGame, setLoadingGame] = useState(false);
  const [currentNode, setCurrentNode] = useState<GameNode | null>(null);
  const [, setTreeRev] = useState(0);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');

  // Live editing & auto-save state (variations + inline comment editor)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const commentNodeRef = useRef<GameNode | null>(null);

  // Interactive Exercise Mode (hides solution until solved on board or revealed)
  const [exHidden, setExHidden] = useState(false);
  const [exStatus, setExStatus] = useState<'ask' | 'ok' | 'bad' | 'solved'>('ask');
  const replyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Optional AI translation toolbar
  const [aiReady, setAiReady] = useState(false);
  const [trLang, setTrLang] = useState<AppLang>(() => (language() === 'el' ? 'el' : 'en'));
  const [trOpen, setTrOpen] = useState(false);
  const [translating, setTranslating] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    void api
      .get<{ ready: boolean }>('/api/assistant/config')
      .then((r) => setAiReady(Boolean(r.ready)))
      .catch(() => setAiReady(false));
  }, [configVersion]);

  useEffect(() => {
    return onServerEvent('bookTranslate', (p: { dbId?: string; done: number; total: number; running: boolean }) => {
      if (p?.dbId !== dbId) return;
      if (p.running) setTranslating({ done: p.done, total: Math.max(1, p.total) });
      else setTranslating(null);
    });
  }, [dbId]);

  // Load ordered TOC
  useEffect(() => {
    let alive = true;
    setLoadingToc(true);
    api
      .get<{ items: BookTocItem[]; title: string }>(`/api/assistant/book-toc/${dbId}`)
      .then((r) => {
        if (!alive) return;
        setToc(r.items);
        setBookTitle(r.title);
        setActiveId((prev) => {
          if (prev && r.items.some((x) => x.id === prev)) return prev;
          const saved = loadBookmark(dbId);
          if (saved && r.items.some((x) => x.id === saved)) return saved;
          return r.items[0]?.id ?? null;
        });
      })
      .catch(reportError)
      .finally(() => {
        if (alive) setLoadingToc(false);
      });
    return () => {
      alive = false;
    };
  }, [dbId, refreshToken]);

  const activeItem = useMemo(() => toc.find((x) => x.id === activeId) ?? null, [toc, activeId]);

  // Load selected chapter/game PGN
  useEffect(() => {
    if (!activeId) {
      setGame(null);
      setCurrentNode(null);
      return;
    }
    saveBookmark(dbId, activeId);
    let alive = true;
    setLoadingGame(true);
    if (replyTimer.current) {
      clearTimeout(replyTimer.current);
      replyTimer.current = null;
    }
    api
      .get<{ pgn: string }>(`/api/db/${dbId}/game/${activeId}`)
      .then((r) => {
        if (!alive) return;
        const parsed = parseGames(r.pgn)[0]?.game ?? null;
        setGame(parsed);
        setCurrentNode(parsed?.root ?? null);
        if (parsed) {
          const isEx =
            parsed.headers.BookKind === 'exercise' ||
            parsed.headers.Exercise !== undefined;
          const startSide = parsed.startTurn === 1 ? 'black' : 'white';
          setOrientation(isEx ? startSide : 'white');
          if (isEx && parsed.root.children.length > 0) {
            setExHidden(true);
            setExStatus('ask');
          } else {
            setExHidden(false);
            setExStatus('ask');
          }
        }
      })
      .catch(reportError)
      .finally(() => {
        if (alive) setLoadingGame(false);
      });
    return () => {
      alive = false;
    };
  }, [dbId, activeId, refreshToken]);

  useEffect(() => {
    return () => {
      if (replyTimer.current) clearTimeout(replyTimer.current);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  // Keep inline comment draft synced to the active move/node
  useEffect(() => {
    commentNodeRef.current = currentNode;
    setCommentDraft(currentNode?.comment ?? '');
  }, [currentNode]);

  // Serialized auto-save of edited game back into SQLite (.kbdb)
  const persistGame = useCallback(
    (g: Game, gid: number) => {
      const pgn = writeGame(g, { maxLine: 0 });
      const plies = g.plyCount();
      setSaveState('saving');
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveQueueRef.current = saveQueueRef.current
        .catch(() => {})
        .then(async () => {
          try {
            await api.put(`/api/db/${dbId}/game/${gid}`, { pgn });
            setToc((prev) =>
              prev.map((it) =>
                it.id === gid ? { ...it, plies, solved: it.isExercise ? plies > 0 : it.solved } : it,
              ),
            );
            onGameSaved?.();
            setSaveState('saved');
            saveTimerRef.current = setTimeout(() => setSaveState('idle'), 2200);
          } catch (err) {
            setSaveState('error');
            reportError(err);
          }
        });
    },
    [dbId, onGameSaved],
  );

  const filteredToc = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return toc.filter((it) => {
      if (kindFilter !== 'all' && it.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q) ||
        it.chapter.toLowerCase().includes(q) ||
        it.subtitle.toLowerCase().includes(q)
      );
    });
  }, [toc, filter, kindFilter]);

  const activeIdx = useMemo(() => toc.findIndex((x) => x.id === activeId), [toc, activeId]);
  const prevItem = activeIdx > 0 ? toc[activeIdx - 1] : null;
  const nextItem = activeIdx >= 0 && activeIdx + 1 < toc.length ? toc[activeIdx + 1] : null;

  const showBoard = useMemo(() => {
    if (!game) return Boolean(activeItem && (activeItem.kind !== 'text' || activeItem.hasFen || activeItem.plies > 0));
    if (game.root.children.length > 0) return true;
    if (!game.isStandardStart) return true;
    return false;
  }, [game, activeItem]);

  const isExerciseWithSolution = Boolean(
    game &&
      (game.headers.BookKind === 'exercise' || game.headers.Exercise !== undefined) &&
      game.root.children.length > 0,
  );

  const stepBack = useCallback(() => {
    setCurrentNode((n) => (n?.parent ? n.parent : n));
  }, []);

  const stepForward = useCallback(() => {
    if (exHidden) return;
    setCurrentNode((n) => (n?.children[0] ? n.children[0] : n));
  }, [exHidden]);

  const toStart = useCallback(() => {
    if (game) setCurrentNode(game.root);
  }, [game]);

  const toEnd = useCallback(() => {
    if (!game || exHidden) return;
    let n = currentNode ?? game.root;
    while (n.children[0]) n = n.children[0];
    setCurrentNode(n);
  }, [game, currentNode, exHidden]);

  // Arrow key navigation inside book reader
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepBack();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepForward();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stepBack, stepForward]);

  const activeFen = currentNode?.fen ?? game?.startFen ?? START_FEN;
  const activeTurnSide = useMemo<'white' | 'black'>(() => {
    try {
      return Position.fromFen(activeFen).turn === 1 ? 'black' : 'white';
    } catch {
      return 'white';
    }
  }, [activeFen]);

  // Handle user playing a move on the board in Exercise Mode
  const handleExerciseMove = useCallback(
    (from: number, to: number, promo: number) => {
      if (!game || !currentNode || !exHidden) return;
      const match = currentNode.children.find((ch) => {
        const pr = (ch.move >> 14) & 7;
        return moveFrom(ch.move) === from && moveTo(ch.move) === to && (!promo || pr === promo);
      });
      if (!match) {
        setExStatus('bad');
        return;
      }
      setCurrentNode(match);
      if (!match.children.length) {
        setExStatus('solved');
        setExHidden(false);
        return;
      }
      setExStatus('ok');
      // Auto-play the book's reply so the student continues solving the sequence
      const reply = match.children[0];
      if (reply) {
        replyTimer.current = setTimeout(() => {
          setCurrentNode(reply);
          if (!reply.children.length) {
            setExStatus('solved');
            setExHidden(false);
          } else {
            setExStatus('ask');
          }
        }, 280);
      }
    },
    [game, currentNode, exHidden],
  );

  // Handle user playing a move on the board in live study mode (!exHidden): add variation or follow existing move & auto-save
  const handleLiveMove = useCallback(
    (from: number, to: number, promo: number) => {
      if (!game || !currentNode || !activeId || exHidden) return;
      let pos: Position;
      try {
        pos = Position.fromFen(currentNode.fen);
      } catch {
        return;
      }
      const legal = pos.legalMoves().find((m) => moveFrom(m) === from && moveTo(m) === to && (!promo || movePromo(m) === promo));
      if (!legal) return;
      const existing = currentNode.children.find((ch) => ch.move === legal);
      if (existing) {
        setCurrentNode(existing);
        return;
      }
      const next = game.addMove(currentNode, legal, pos);
      setCurrentNode(next);
      setTreeRev((r) => r + 1);
      persistGame(game, activeId);
    },
    [game, currentNode, activeId, exHidden, persistGame],
  );

  // Delete the currently selected move (and its subtree) and auto-save
  const handleDeleteCurrentMove = useCallback(() => {
    if (!game || !currentNode || !currentNode.parent || !activeId || exHidden) return;
    const parent = currentNode.parent;
    const idx = parent.children.indexOf(currentNode);
    if (idx < 0) return;
    parent.children.splice(idx, 1);
    setCurrentNode(parent);
    setTreeRev((r) => r + 1);
    persistGame(game, activeId);
  }, [game, currentNode, activeId, exHidden, persistGame]);

  // Save inline comment edit on Save / Ctrl+Enter / blur
  const commitComment = useCallback(
    (closeAfter = false) => {
      const target = commentNodeRef.current;
      if (!game || !target || !activeId) {
        if (closeAfter) setCommentOpen(false);
        return;
      }
      const cleaned = commentDraft.replace(/[{}]/g, (c) => (c === '{' ? '(' : ')')).trim();
      if (cleaned !== target.comment.trim()) {
        target.comment = cleaned;
        setTreeRev((r) => r + 1);
        persistGame(game, activeId);
      }
      if (closeAfter) setCommentOpen(false);
    },
    [game, activeId, commentDraft, persistGame],
  );

  const selectedNodeLabel = useMemo(() => {
    if (!game || !currentNode || currentNode.isRoot) {
      return L('Σχόλιο κεφαλαίου', 'Chapter comment');
    }
    const isWhite = currentNode.whiteMoved(game.startTurn);
    const num = currentNode.moveNumber(game.startFullmove, game.startTurn);
    return `${num}${isWhite ? '.' : '...'} ${displaySan(currentNode.san, style)}`;
  }, [game, currentNode, style]);

  const retryExercise = () => {
    if (!game) return;
    if (replyTimer.current) clearTimeout(replyTimer.current);
    setCurrentNode(game.root);
    setExHidden(true);
    setExStatus('ask');
  };

  const runTranslation = async () => {
    if (translating) return;
    setTranslating({ done: 0, total: 1 });
    try {
      const r = await api.post<{ translatedGames: number; translatedComments: number }>('/api/assistant/translate-db', {
        dbId,
        targetLang: trLang,
      });
      toast(
        `${L('Μεταφράστηκαν', 'Translated')} ${fmtNum(r.translatedComments)} ${L('σχόλια σε', 'comments across')} ${fmtNum(r.translatedGames)} ${L('ενότητες', 'entries')}`,
        'ok',
      );
      setTrOpen(false);
      onDatabaseUpdated?.();
    } catch (err) {
      if (!/Ακυρώθηκε|Aborted/i.test((err as Error).message)) reportError(err);
    } finally {
      setTranslating(null);
    }
  };

  const cancelTranslation = () => {
    void api.post(`/api/assistant/translate-db/${dbId}/cancel`, {}).catch(() => {});
  };

  // Recursive inline move + variation + prose renderer
  const renderMoveTree = (parent: GameNode, isMainline: boolean): React.ReactNode => {
    if (!game || !parent.children.length) return null;
    const nodes: React.ReactNode[] = [];
    let cur: GameNode | null = parent;
    let firstInLine = true;

    while (cur && cur.children.length) {
      const main: GameNode = cur.children[0];
      const alts: GameNode[] = cur.children.slice(1);
      const isWhite = main.whiteMoved(game.startTurn);
      const showNum = firstInLine || isWhite || Boolean(main.preComment);
      const numText = `${main.moveNumber(game.startFullmove, game.startTurn)}${isWhite ? '.' : '...'}`;
      const isSelected = currentNode === main;
      const nagStr = main.nags.map((n) => nagSymbol(n)).filter(Boolean).join('');

      if (main.preComment.trim()) {
        nodes.push(
          <span key={`pre-${main.id}`} className="br-inline-comment">
            {main.preComment.trim()}{' '}
          </span>,
        );
      }

      nodes.push(
        <button
          key={`mv-${main.id}`}
          type="button"
          className={`br-mv${isMainline ? ' main' : ''}${isSelected ? ' on' : ''}`}
          onClick={() => setCurrentNode(main)}
        >
          {showNum ? `${numText} ` : ''}
          {displaySan(main.san, style)}
          {nagStr}
        </button>,
      );

      if (main.comment.trim()) {
        const paras = splitParagraphs(main.comment);
        if (isMainline && (paras.length > 1 || main.comment.length > 90)) {
          nodes.push(
            <div key={`cm-${main.id}`} className="br-comment-block">
              {paras.map((p, pi) => (
                <p key={pi}>{p}</p>
              ))}
            </div>,
          );
          firstInLine = true;
        } else {
          nodes.push(
            <span key={`cm-${main.id}`} className="br-inline-comment">
              {' '}
              {main.comment.trim()}{' '}
            </span>,
          );
          firstInLine = true;
        }
      } else {
        firstInLine = false;
      }

      if (alts.length) {
        for (const alt of alts) {
          const altWhite = alt.whiteMoved(game.startTurn);
          const altNum = `${alt.moveNumber(game.startFullmove, game.startTurn)}${altWhite ? '.' : '...'}`;
          const altSelected = currentNode === alt;
          const altNag = alt.nags.map((n) => nagSymbol(n)).filter(Boolean).join('');
          nodes.push(
            <span key={`var-${alt.id}`} className="br-var">
              {' ('}
              {alt.preComment.trim() && <span className="br-inline-comment">{alt.preComment.trim()} </span>}
              <button
                type="button"
                className={`br-mv${altSelected ? ' on' : ''}`}
                onClick={() => setCurrentNode(alt)}
              >
                {altNum} {displaySan(alt.san, style)}
                {altNag}
              </button>
              {alt.comment.trim() && <span className="br-inline-comment"> {alt.comment.trim()} </span>}
              {renderMoveTree(alt, false)}
              {') '}
            </span>,
          );
        }
        firstInLine = true;
      }

      cur = main;
    }

    return <Fragment>{nodes}</Fragment>;
  };

  const counts = useMemo(() => {
    let text = 0;
    let games = 0;
    let exercises = 0;
    for (const it of toc) {
      if (it.kind === 'text') text++;
      else if (it.kind === 'exercise') exercises++;
      else games++;
    }
    return { text, games, exercises };
  }, [toc]);

  return (
    <div className={`br-root${showBoard ? '' : ' no-board'}${tocOpen ? '' : ' toc-closed'}`}>
      {/* Left column: Collapsible Table of Contents */}
      {tocOpen && (
        <aside className="br-toc" aria-label={L('Πίνακας περιεχομένων', 'Table of contents')}>
          <div className="br-toc-head">
            <strong className="br-toc-book" title={bookTitle}>
              {bookTitle || L('Βιβλίο', 'Book')}
            </strong>
            <span className="muted small tnum">
              {fmtNum(toc.length)}
            </span>
            <button
              type="button"
              className="icon-btn br-toc-toggle"
              title={L('Απόκρυψη περιεχομένων', 'Hide contents')}
              aria-label={L('Απόκρυψη περιεχομένων', 'Hide contents')}
              onClick={() => setTocOpen(false)}
            >
              <PanelLeftClose size={15} />
            </button>
          </div>
          <div className="br-toc-search">
            <Search size={13} aria-hidden />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={L('Αναζήτηση κεφαλαίου…', 'Search chapter…')}
            />
          </div>
          <div className="br-toc-chips">
            <button type="button" className={`br-chip${kindFilter === 'all' ? ' on' : ''}`} onClick={() => setKindFilter('all')}>
              {L('Όλα', 'All')}
            </button>
            {counts.text > 0 && (
              <button type="button" className={`br-chip${kindFilter === 'text' ? ' on' : ''}`} onClick={() => setKindFilter('text')}>
                {L('Κείμενο', 'Text')} ({counts.text})
              </button>
            )}
            {counts.games > 0 && (
              <button type="button" className={`br-chip${kindFilter === 'game' ? ' on' : ''}`} onClick={() => setKindFilter('game')}>
                {L('Κεφάλαια', 'Chapters')} ({counts.games})
              </button>
            )}
            {counts.exercises > 0 && (
              <button type="button" className={`br-chip${kindFilter === 'exercise' ? ' on' : ''}`} onClick={() => setKindFilter('exercise')}>
                {L('Ασκήσεις', 'Exercises')} ({counts.exercises})
              </button>
            )}
          </div>
          <div className="br-toc-list">
            {loadingToc && <div className="muted small pad">{L('Φόρτωση περιεχομένων…', 'Loading contents…')}</div>}
            {!loadingToc &&
              filteredToc.map((it) => {
                const Icon = it.kind === 'text' ? FileText : it.kind === 'exercise' ? Puzzle : BookOpen;
                return (
                  <button
                    key={it.id}
                    type="button"
                    className={`br-toc-item${it.id === activeId ? ' on' : ''}`}
                    onClick={() => setActiveId(it.id)}
                  >
                    <Icon size={14} className={`br-ic is-${it.kind}`} aria-hidden />
                    <span className="br-toc-txt">
                      <span className="br-toc-title">{it.title}</span>
                      {it.subtitle && <span className="br-toc-sub">{it.subtitle}</span>}
                    </span>
                    {it.kind === 'exercise' && it.solved && (
                      <Check size={12} className="br-solved-ic" aria-label={L('Με λύση', 'Has solution')} />
                    )}
                  </button>
                );
              })}
            {!loadingToc && filteredToc.length === 0 && (
              <div className="muted small pad">{L('Δεν βρέθηκαν ενότητες.', 'No sections found.')}</div>
            )}
          </div>
        </aside>
      )}

      {/* Center column: Big Interactive Chessboard (hidden cleanly on pure text chapters) */}
      {showBoard && (
        <section className="br-board-col">
          <div className="br-board-wrap">
            <Board
              fen={activeFen}
              orientation={orientation}
              movable={activeTurnSide}
              lastMove={currentNode?.move || undefined}
              shapes={exHidden ? undefined : currentNode?.shapes}
              theme={settings?.boardTheme}
              pieceSet={settings?.pieceSet}
              onMove={exHidden ? handleExerciseMove : handleLiveMove}
            />
          </div>
          <div className="br-board-bar">
            {!tocOpen && (
              <button
                type="button"
                className="icon-btn"
                title={L('Εμφάνιση περιεχομένων', 'Show contents')}
                aria-label={L('Εμφάνιση περιεχομένων', 'Show contents')}
                onClick={() => setTocOpen(true)}
              >
                <PanelLeftOpen size={16} />
              </button>
            )}
            <button type="button" className="icon-btn" title={L('Αρχή', 'Start')} onClick={toStart}>
              <ChevronFirst size={16} />
            </button>
            <button type="button" className="icon-btn" title={L('Πίσω', 'Back')} onClick={stepBack}>
              <ChevronLeft size={16} />
            </button>
            <button type="button" className="icon-btn" title={L('Μπροστά', 'Forward')} disabled={exHidden} onClick={stepForward}>
              <ChevronRight size={16} />
            </button>
            <button type="button" className="icon-btn" title={L('Τέλος', 'End')} disabled={exHidden} onClick={toEnd}>
              <ChevronLast size={16} />
            </button>
            <span className="spacer" />
            {!exHidden && currentNode && !currentNode.isRoot && (
              <button
                type="button"
                className="icon-btn"
                title={L('Διαγραφή κίνησης / βαριάντας', 'Delete move / variation')}
                aria-label={L('Διαγραφή κίνησης / βαριάντας', 'Delete move / variation')}
                onClick={handleDeleteCurrentMove}
              >
                <Trash2 size={15} />
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              title={L('Αναστροφή σκακιέρας', 'Flip board')}
              onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
            >
              <FlipVertical2 size={15} />
            </button>
            {activeItem && (
              <button
                type="button"
                className="small-btn"
                title={L('Άνοιγμα στη σκακιέρα ανάλυσης (με μηχανή)', 'Open in full analysis board')}
                onClick={() =>
                  openTab({
                    id: newTabId('game'),
                    kind: 'game',
                    title: activeItem.title,
                    source: { dbId, gameId: activeItem.id },
                  })
                }
              >
                <ExternalLink size={13} aria-hidden />
                {L('Ανάλυση', 'Analyze')}
              </button>
            )}
          </div>

          {isExerciseWithSolution && (
            <div className={`br-ex-bar is-${exStatus}`}>
              <div className="br-ex-msg">
                {exStatus === 'solved'
                  ? L('Η άσκηση λύθηκε. Δες όλη τη λύση δεξιά.', 'Exercise solved. View the full solution on the right.')
                  : exStatus === 'ok'
                    ? L('Σωστή κίνηση. Συνέχισε…', 'Correct move. Continue…')
                    : exStatus === 'bad'
                      ? L('Δεν είναι η κίνηση της λύσης. Δοκίμασε ξανά.', 'Not the solution move. Try again.')
                      : activeTurnSide === 'white'
                        ? L('Παίζουν τα Λευκά. Παίξε τη λύση στη σκακιέρα.', 'White to move. Play the solution on the board.')
                        : L('Παίζουν τα Μαύρα. Παίξε τη λύση στη σκακιέρα.', 'Black to move. Play the solution on the board.')}
              </div>
              <div className="br-ex-actions">
                {exHidden ? (
                  <button
                    type="button"
                    className="small-btn"
                    onClick={() => {
                      setExHidden(false);
                      setExStatus('ask');
                    }}
                  >
                    <Eye size={13} aria-hidden />
                    {L('Δείξε λύση', 'Show solution')}
                  </button>
                ) : (
                  <button type="button" className="small-btn" onClick={retryExercise}>
                    <RotateCcw size={13} aria-hidden />
                    {L('Ξανά άσκηση', 'Retry exercise')}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Right column: Clean eBook Reading Page */}
      <article className="br-page-col">
        <header className="br-page-head">
          <div className="br-page-head-left">
            {!tocOpen && !showBoard && (
              <button
                type="button"
                className="icon-btn"
                title={L('Εμφάνιση περιεχομένων', 'Show contents')}
                aria-label={L('Εμφάνιση περιεχομένων', 'Show contents')}
                onClick={() => setTocOpen(true)}
              >
                <PanelLeftOpen size={16} />
              </button>
            )}
            <div className="br-page-head-main">
              <h2>{activeItem?.title || L('Διάλεξε κεφάλαιο', 'Select a chapter')}</h2>
              {activeItem && (
                <div className="muted small">
                  {activeItem.kind === 'text'
                    ? L('Ενότητα κειμένου', 'Text section')
                    : activeItem.kind === 'exercise'
                      ? activeItem.solved
                        ? L('Διαδραστική άσκηση', 'Interactive exercise')
                        : L('Άσκηση χωρίς λύση', 'Unsolved exercise')
                      : [activeItem.event, activeItem.round ? `${L('γύρος', 'rd')} ${activeItem.round}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                </div>
              )}
            </div>
          </div>
          <div className="br-page-head-actions">
            {saveState === 'saving' && (
              <span className="br-save-pill">
                <Loader2 size={12} className="br-spin" aria-hidden />
                {L('Αποθήκευση…', 'Saving…')}
              </span>
            )}
            {saveState === 'saved' && (
              <span className="br-save-pill ok">
                <Check size={12} aria-hidden />
                {L('Αποθηκεύτηκε', 'Saved')}
              </span>
            )}
            {game && !exHidden && (
              <button
                type="button"
                className={`small-btn${commentOpen ? ' primary' : ''}`}
                title={L('Προσθήκη ή επεξεργασία σχολίου στην επιλεγμένη κίνηση', 'Add or edit comment on the selected move')}
                onClick={() => {
                  if (commentOpen) commitComment(true);
                  else {
                    commentNodeRef.current = currentNode;
                    setCommentDraft(currentNode?.comment ?? '');
                    setCommentOpen(true);
                  }
                }}
              >
                <MessageSquare size={13} aria-hidden />
                {L('Σχόλιο', 'Comment')}
              </button>
            )}
            {aiReady && (
              <div className="br-tr-wrap">
                {translating ? (
                  <div className="br-tr-busy">
                    <Loader2 size={14} className="br-spin" aria-hidden />
                    <span className="small tnum">
                      {L('Μετάφραση…', 'Translating…')} {translating.done}/{translating.total}
                    </span>
                    <button type="button" className="small-btn" onClick={cancelTranslation}>
                      <Square size={11} aria-hidden />
                      {L('Διακοπή', 'Stop')}
                    </button>
                  </div>
                ) : trOpen ? (
                  <div className="br-tr-bar">
                    <select value={trLang} onChange={(e) => setTrLang(e.target.value as AppLang)}>
                      {APP_LANGS.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.name}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="small-btn primary" onClick={() => void runTranslation()}>
                      {L('Μετάφραση', 'Translate')}
                    </button>
                    <button type="button" className="small-btn" onClick={() => setTrOpen(false)}>
                      {L('Άκυρο', 'Cancel')}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="small-btn"
                    title={L('Μετάφραση σχολίων και τίτλων με AI (οι κινήσεις μένουν 100% άθικτες)', 'Translate comments and titles with AI (all moves stay 100% untouched)')}
                    onClick={() => setTrOpen(true)}
                  >
                    <Languages size={14} aria-hidden />
                    {L('Μετάφραση AI', 'AI Translate')}
                  </button>
                )}
              </div>
            )}
          </div>
        </header>

        {commentOpen && game && !exHidden && (
          <div className="br-comment-editor">
            <div className="br-comment-editor-head">
              <span className="small">
                <strong>{selectedNodeLabel}</strong>
              </span>
              <div className="br-comment-editor-btns">
                <button type="button" className="small-btn primary" onClick={() => commitComment(true)}>
                  {L('Αποθήκευση', 'Save')}
                </button>
                <button
                  type="button"
                  className="small-btn"
                  onClick={() => {
                    setCommentDraft(currentNode?.comment ?? '');
                    setCommentOpen(false);
                  }}
                >
                  {L('Άκυρο', 'Cancel')}
                </button>
              </div>
            </div>
            <textarea
              rows={3}
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              onBlur={() => commitComment(false)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  commitComment(true);
                }
              }}
              placeholder={L('Γράψε σχόλιο για αυτή τη θέση ή κίνηση (Ctrl+Enter για αποθήκευση)…', 'Write a note for this position or move (Ctrl+Enter to save)…')}
            />
          </div>
        )}

        <div className="br-page-body">
          {loadingGame && <p className="muted">{L('Φόρτωση κεφαλαίου…', 'Loading chapter…')}</p>}

          {!loadingGame && game && (
            <div className="br-prose">
              {game.root.comment.trim() && (
                <div className="br-intro">
                  {splitParagraphs(game.root.comment).map((p, idx) => (
                    <p key={idx}>{p}</p>
                  ))}
                </div>
              )}

              {game.root.children.length > 0 &&
                (exHidden ? (
                  <div className="br-hidden-sol">
                    <Puzzle size={16} aria-hidden />
                    <span>
                      {L(
                        'Η λύση είναι κρυμμένη. Παίξε τη σωστή κίνηση στη σκακιέρα ή πάτα «Δείξε λύση».',
                        'The solution is hidden. Play the right move on the board or click "Show solution".',
                      )}
                    </span>
                  </div>
                ) : (
                  <div className="br-moves-flow">
                    {renderMoveTree(game.root, true)}
                    {game.headers.Result && game.headers.Result !== '*' && (
                      <span className="br-res"> {game.headers.Result.replace('1/2-1/2', '½-½')}</span>
                    )}
                  </div>
                ))}

              {!game.root.comment.trim() && game.root.children.length === 0 && (
                <p className="muted">
                  {activeItem?.kind === 'exercise'
                    ? L(
                        'Θέση άσκησης από διάγραμμα (χωρίς συνδεδεμένη λύση ακόμα).',
                        'Exercise diagram position (no solution moves attached yet).',
                      )
                    : L('Κενή ενότητα.', 'Empty section.')}
                </p>
              )}
            </div>
          )}
        </div>

        <footer className="br-page-foot">
          <button type="button" className="small-btn" disabled={!prevItem} onClick={() => prevItem && setActiveId(prevItem.id)}>
            <ChevronLeft size={14} aria-hidden />
            {L('Προηγούμενο κεφάλαιο', 'Previous chapter')}
          </button>
          <span className="muted small tnum">
            {activeIdx >= 0 ? `${activeIdx + 1} / ${toc.length}` : ''}
          </span>
          <button type="button" className="small-btn" disabled={!nextItem} onClick={() => nextItem && setActiveId(nextItem.id)}>
            {L('Επόμενο κεφάλαιο', 'Next chapter')}
            <ChevronRight size={14} aria-hidden />
          </button>
        </footer>
      </article>
    </div>
  );
}
