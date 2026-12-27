/**
 * "Improve" tab: opens on a clean Visual Hub with 5 large illustrated cards (Tactics, Openings,
 * Endgames, Strategy, Coordinates) and live progress badges. Entering any section replaces the
 * stacked bars with a single compact row: "<- Improve" + subtle quick-switcher + section tools.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  BookOpen,
  Compass,
  Crown,
  Flame,
  GraduationCap,
  Grid3x3,
  Puzzle,
  RotateCcw,
  Swords,
  Trophy,
} from 'lucide-react';
import { L, Lv, fmtNum } from '../i18n.ts';
import { useApp, type Tab } from '../store.ts';
import { useAssistantStore } from '../assistant/store.ts';
import { sectionName, sectionNote, type Section } from '../tactics/sections.ts';
import { Coordinates } from '../tactics/Coordinates.tsx';
import { GameLessons } from '../tactics/GameLessons.tsx';
import { EndgameCourse } from '../tactics/EndgameCourse.tsx';
import { OpeningsPage } from '../tactics/OpeningsPage.tsx';
import { endgameLessonsApi, useEndgameSeen } from '../tactics/endgameLessons.ts';
import { gamesApi, useGameProgress } from '../tactics/gameLessons.ts';
import { setUiLater, useTactics } from '../tactics/store.ts';
import { EndgamePlay } from '../play/EndgamePlay.tsx';
import { TacticsWindow } from './TacticsWindow.tsx';
import '../tactics/improve.css';

type TacticsTab = Extract<Tab, { kind: 'tactics' }>;
type ImprovePage = 'tactics' | 'openings' | 'endgame' | 'strategy' | 'coordinates';

const PAGES: readonly ImprovePage[] = ['tactics', 'openings', 'endgame', 'strategy', 'coordinates'];
const ICONS: Record<ImprovePage, typeof Puzzle> = {
  tactics: Puzzle,
  openings: BookOpen,
  endgame: Crown,
  strategy: Compass,
  coordinates: Grid3x3,
};

function pageName(p: ImprovePage): string {
  if (p === 'openings') return L('Ανοίγματα', 'Openings');
  if (p === 'coordinates') return L('Συντεταγμένες', 'Coordinates');
  return sectionName(p as Section);
}

function pageNote(p: ImprovePage): string {
  if (p === 'openings') return L('Εκπαίδευση ρεπερτορίου ανοιγμάτων', 'Opening repertoire training');
  if (p === 'coordinates') return L('Εξάσκηση στις συντεταγμένες της σκακιέρας', 'Chessboard coordinate trainer');
  return sectionNote(p as Section);
}

/** Custom lightweight SVG chess scenes for the 5 Improve Hub cards. */
function TacticsArt() {
  return (
    <svg className="imp-art-svg is-wide" viewBox="0 0 220 120" aria-hidden>
      <g opacity="0.9">
        {Array.from({ length: 16 }, (_, i) => {
          const r = Math.floor(i / 4);
          const c = i % 4;
          const dark = (r + c) % 2 === 1;
          return <rect key={i} x={108 + c * 24} y={12 + r * 24} width="24" height="24" rx="2" fill={dark ? 'rgba(147,197,253,0.22)' : 'rgba(255,255,255,0.06)'} />;
        })}
      </g>
      <rect x="132" y="36" width="24" height="24" rx="2" fill="rgba(255,212,71,0.34)" stroke="#ffd447" strokeWidth="1.4" />
      <rect x="180" y="12" width="24" height="24" rx="2" fill="rgba(248,113,113,0.32)" />
      <rect x="180" y="60" width="24" height="24" rx="2" fill="rgba(248,113,113,0.32)" />
      <path d="M120 84 L120 48 L140 48" fill="none" stroke="#ffd447" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      <polygon points="148,48 138,42 138,54" fill="#ffd447" />
      <line x1="154" y1="42" x2="186" y2="26" stroke="#93c5fd" strokeWidth="2.2" strokeDasharray="4 3" />
      <line x1="154" y1="54" x2="186" y2="70" stroke="#93c5fd" strokeWidth="2.2" strokeDasharray="4 3" />
      <circle cx="144" cy="48" r="7" fill="#ffd447" />
      <text x="192" y="29" textAnchor="middle" fill="#fecaca" fontSize="14" fontWeight="700">♔</text>
      <text x="192" y="77" textAnchor="middle" fill="#fecaca" fontSize="14" fontWeight="700">♕</text>
      <g transform="translate(20, 26)">
        <rect x="0" y="0" width="70" height="26" rx="13" fill="rgba(15,23,42,0.55)" stroke="rgba(147,197,253,0.45)" />
        <text x="35" y="17" textAnchor="middle" fill="#ffd447" fontSize="12" fontWeight="700" fontFamily="system-ui, sans-serif">Nf7+!</text>
        <rect x="10" y="38" width="60" height="24" rx="12" fill="rgba(15,23,42,0.45)" stroke="rgba(255,255,255,0.22)" />
        <text x="40" y="54" textAnchor="middle" fill="#bfdbfe" fontSize="11" fontWeight="600" fontFamily="system-ui, sans-serif">Glicko-2</text>
      </g>
    </svg>
  );
}

function OpeningsArt() {
  return (
    <svg className="imp-art-svg" viewBox="0 0 160 116" aria-hidden>
      <path d="M24 58 C48 58 52 28 76 28" fill="none" stroke="#5eead4" strokeWidth="2.4" />
      <path d="M24 58 C48 58 52 88 76 88" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth="2" />
      <path d="M76 28 C100 28 104 18 128 18" fill="none" stroke="#ffd447" strokeWidth="2.4" />
      <path d="M76 28 C100 28 104 46 128 46" fill="none" stroke="#5eead4" strokeWidth="2" opacity="0.7" />
      <path d="M76 88 C100 88 104 76 128 76" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.8" />
      <rect x="6" y="47" width="34" height="22" rx="11" fill="#ffd447" />
      <text x="23" y="62" textAnchor="middle" fill="#06282a" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">e4</text>
      <rect x="60" y="17" width="34" height="22" rx="11" fill="rgba(13,148,136,0.75)" stroke="#5eead4" />
      <text x="77" y="32" textAnchor="middle" fill="#fff" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">c5</text>
      <rect x="60" y="77" width="34" height="22" rx="11" fill="rgba(6,36,40,0.68)" stroke="rgba(255,255,255,0.3)" />
      <text x="77" y="92" textAnchor="middle" fill="#ccfbf1" fontSize="11" fontWeight="600" fontFamily="system-ui, sans-serif">e5</text>
      <rect x="114" y="7" width="38" height="22" rx="11" fill="rgba(255,212,71,0.22)" stroke="#ffd447" />
      <text x="133" y="22" textAnchor="middle" fill="#ffd447" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">Nf3</text>
      <rect x="114" y="35" width="38" height="22" rx="11" fill="rgba(6,36,40,0.68)" stroke="rgba(94,234,212,0.5)" />
      <text x="133" y="50" textAnchor="middle" fill="#99f6e4" fontSize="11" fontWeight="600" fontFamily="system-ui, sans-serif">Nc3</text>
      <rect x="114" y="65" width="38" height="22" rx="11" fill="rgba(6,36,40,0.55)" stroke="rgba(255,255,255,0.25)" />
      <text x="133" y="80" textAnchor="middle" fill="#ccfbf1" fontSize="11" fontWeight="600" fontFamily="system-ui, sans-serif">Bb5</text>
    </svg>
  );
}

function EndgameArt() {
  return (
    <svg className="imp-art-svg" viewBox="0 0 150 116" aria-hidden>
      {Array.from({ length: 16 }, (_, i) => {
        const r = Math.floor(i / 4);
        const c = i % 4;
        const dark = (r + c) % 2 === 1;
        return <rect key={i} x={34 + c * 24} y={10 + r * 24} width="24" height="24" rx="2" fill={dark ? 'rgba(253,224,71,0.18)' : 'rgba(255,255,255,0.06)'} />;
      })}
      <rect x="82" y="10" width="24" height="24" rx="2" fill="rgba(255,212,71,0.34)" stroke="#ffd447" strokeWidth="1.4" />
      <line x1="94" y1="80" x2="94" y2="30" stroke="#ffd447" strokeWidth="3" strokeLinecap="round" />
      <polygon points="94,20 88,31 100,31" fill="#ffd447" />
      <text x="94" y="99" textAnchor="middle" fill="#fef08a" fontSize="16" fontWeight="700">♙</text>
      <text x="70" y="75" textAnchor="middle" fill="#fff" fontSize="17" fontWeight="700">♔</text>
      <text x="118" y="51" textAnchor="middle" fill="#fed7aa" fontSize="17" fontWeight="700">♚</text>
      <text x="94" y="27" textAnchor="middle" fill="#ffd447" fontSize="14" fontWeight="700">♕</text>
    </svg>
  );
}

function StrategyArt() {
  return (
    <svg className="imp-art-svg" viewBox="0 0 156 116" aria-hidden>
      {Array.from({ length: 16 }, (_, i) => {
        const r = Math.floor(i / 4);
        const c = i % 4;
        const dark = (r + c) % 2 === 1;
        return <rect key={i} x={38 + c * 24} y={10 + r * 24} width="24" height="24" rx="2" fill={dark ? 'rgba(196,181,253,0.19)' : 'rgba(255,255,255,0.05)'} />;
      })}
      <circle cx="98" cy="46" r="9" fill="none" stroke="#ffd447" strokeWidth="2.4" />
      <line x1="50" y1="94" x2="122" y2="22" stroke="#c4b5fd" strokeWidth="2.6" strokeLinecap="round" strokeDasharray="5 4" />
      <polygon points="126,18 116,20 124,28" fill="#c4b5fd" />
      <text x="98" y="52" textAnchor="middle" fill="#ffd447" fontSize="15" fontWeight="700">♘</text>
      <text x="74" y="76" textAnchor="middle" fill="#e9d5ff" fontSize="14" fontWeight="700">♙</text>
      <text x="122" y="76" textAnchor="middle" fill="#e9d5ff" fontSize="14" fontWeight="700">♙</text>
      <text x="50" y="100" textAnchor="middle" fill="#ddd6fe" fontSize="15" fontWeight="700">♗</text>
    </svg>
  );
}

function CoordinatesArt() {
  return (
    <svg className="imp-art-svg" viewBox="0 0 156 116" aria-hidden>
      {Array.from({ length: 16 }, (_, i) => {
        const r = Math.floor(i / 4);
        const c = i % 4;
        const dark = (r + c) % 2 === 1;
        return (
          <rect
            key={i}
            x={38 + c * 24}
            y={10 + r * 24}
            width="24"
            height="24"
            rx="2"
            fill={dark ? 'rgba(103,232,249,0.18)' : 'rgba(255,255,255,0.05)'}
            stroke="rgba(255,255,255,0.1)"
            strokeWidth="0.7"
          />
        );
      })}
      <rect x="86" y="34" width="24" height="24" rx="3" fill="rgba(255,212,71,0.28)" stroke="#ffd447" strokeWidth="1.6" />
      <circle cx="98" cy="46" r="18" fill="none" stroke="rgba(255,212,71,0.35)" strokeWidth="1.2" />
      <text x="98" y="50" textAnchor="middle" fill="#ffd447" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">e4</text>
      <text x="74" y="74" textAnchor="middle" fill="#a5f3fc" fontSize="10" fontWeight="600" fontFamily="system-ui, sans-serif">d5</text>
      <text x="122" y="26" textAnchor="middle" fill="#a5f3fc" fontSize="10" fontWeight="600" fontFamily="system-ui, sans-serif">f6</text>
    </svg>
  );
}

export function ImproveWindow({ tab, active }: { tab: TacticsTab; active: boolean }) {
  const savedRaw = useApp((s) => (s.settings?.ui as Record<string, unknown> | undefined)?.improvePage);
  const library = useApp((s) => s.library);
  const coordsBestMap = useApp((s) => (s.settings?.ui as Record<string, unknown> | undefined)?.coordsBest as Record<string, number> | undefined);
  const pendingTraining = useAssistantStore((s) => s.pendingTraining);

  const [page, setPage] = useState<ImprovePage | 'hub'>(() => (tab.deck !== undefined ? 'tactics' : 'hub'));
  const prevSavedRef = useRef<unknown>(savedRaw);

  // React to external jumps (e.g. NightFlight "Get puzzles", Assistant "start_training", Mistake Bank deck)
  useEffect(() => {
    if (savedRaw === prevSavedRef.current) return;
    prevSavedRef.current = savedRaw;
    if (savedRaw === 'hub') setPage('hub');
    else if (PAGES.includes(savedRaw as ImprovePage)) setPage(savedRaw as ImprovePage);
  }, [savedRaw]);

  useEffect(() => {
    if (tab.deck !== undefined) setPage('tactics');
  }, [tab.deck, tab.deckSeq]);

  useEffect(() => {
    if (!pendingTraining) return;
    if (pendingTraining.page === 'coordinates') {
      useAssistantStore.getState().setPendingTraining(null);
      setPage('coordinates');
    } else if (PAGES.includes(pendingTraining.page as ImprovePage)) {
      setPage(pendingTraining.page as ImprovePage);
    }
  }, [pendingTraining]);

  // Live progress metrics for the Visual Hub
  const { puzzles, ratings, due, streak } = useTactics();
  const endgameSeen = useEndgameSeen();
  const gameProgress = useGameProgress();
  const [endgameTotal, setEndgameTotal] = useState(36);
  const [strategyTotal, setStrategyTotal] = useState(50);

  useEffect(() => {
    if (!active) return;
    const t = useTactics.getState();
    void t.checkPuzzles().catch(() => {});
    if (!t.ratings) void t.refresh().catch(() => {});
    void endgameLessonsApi
      .list()
      .then((r) => setEndgameTotal(r.items.length))
      .catch(() => {});
    void gamesApi
      .list()
      .then((r) => setStrategyTotal(r.items.length))
      .catch(() => {});
  }, [active]);

  const endgameDone = endgameSeen.seen.length;
  const strategyDone = useMemo(() => Object.values(gameProgress).filter((p) => p?.done).length, [gameProgress]);
  const openingsCount = useMemo(() => library.filter((d) => d.games > 0).length, [library]);
  const coordsBest = useMemo(() => {
    if (!coordsBestMap || typeof coordsBestMap !== 'object') return 0;
    const vals = Object.values(coordsBestMap).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    return vals.length ? Math.max(...vals) : 0;
  }, [coordsBestMap]);

  const openPage = (next: ImprovePage | 'hub') => {
    setPage(next);
    prevSavedRef.current = next;
    setUiLater({ improvePage: next });
  };

  // each page mounts on first open and stays mounted (preserves the active puzzle)
  const visited = useRef(new Set<ImprovePage>());
  if (page !== 'hub') visited.current.add(page);
  // single nav bar when inside a section: "<- Improve" + subtle quick-switcher + section modes/tools
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);

  return (
    <div className="improve">
      {page !== 'hub' && (
        <nav className="imp-nav" aria-label={L('Βελτίωση', 'Improve')}>
          <button type="button" className="kb-btn ghost sm imp-back" onClick={() => openPage('hub')}>
            <ArrowLeft size={15} aria-hidden />
            {L('Βελτίωση', 'Improve')}
          </button>
          <span className="imp-vr" aria-hidden />
          <div className="imp-quick" data-guide="improve" role="tablist" aria-label={L('Γρήγορη εναλλαγή', 'Quick switch')}>
            {PAGES.map((s) => {
              const Icon = ICONS[s];
              return (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  data-guide={`nav-${s}`}
                  aria-selected={s === page}
                  aria-label={pageName(s)}
                  title={pageNote(s)}
                  onClick={() => s !== page && openPage(s)}
                >
                  <Icon size={14} aria-hidden />
                  <span className="imp-lbl">{pageName(s)}</span>
                </button>
              );
            })}
          </div>
          <div className="imp-slot" ref={setSlot} />
        </nav>
      )}

      <div className="improve-body">
        {page === 'hub' && (
          <div className="tx imp-hub-wrap">
            <div className="imp-hub" data-guide="improve">
              <header className="imp-hub-head">
                <h1 className="kb-title">{L('Βελτίωση', 'Improve')}</h1>
                <p className="muted">
                  {L('Τακτικά, ανοίγματα, φινάλε, στρατηγική και συντεταγμένες σε ένα μέρος', 'Tactics, openings, endgames, strategy and board vision in one place')}
                </p>
              </header>

              <div className="imp-hub-grid">
                <button type="button" className="imp-card is-tactics is-featured" data-guide="nav-tactics" onClick={() => openPage('tactics')}>
                  <TacticsArt />
                  <span className="imp-card-txt">
                    <span className="imp-card-title">
                      <Puzzle size={20} aria-hidden />
                      {pageName('tactics')}
                    </span>
                    <span className="imp-card-desc">
                      {L(
                        'Puzzles με βαθμολογία Glicko-2, έξυπνη επανάληψη, κύκλοι Woodpecker και γύροι χρόνου',
                        'Solve Glicko-2 puzzles, spaced review, cycles, and timed runs',
                      )}
                    </span>
                    <span className="imp-card-badges">
                      {(puzzles ?? 0) > 0 && ratings?.standard && (
                        <span className="imp-hub-pill tnum">
                          <Trophy size={13} aria-hidden />
                          {Lv('Βαθμός {n}', 'Rating {n}', { n: Math.round(ratings.standard.rating) })}
                        </span>
                      )}
                      {due > 0 && (
                        <span className="imp-hub-pill is-accent tnum">
                          <RotateCcw size={13} aria-hidden />
                          {Lv('{n} για επανάληψη', '{n} for review', { n: fmtNum(due) })}
                        </span>
                      )}
                      {streak > 0 && (
                        <span className="imp-hub-pill tnum">
                          <Flame size={13} aria-hidden />
                          {fmtNum(streak)} {streak === 1 ? L('μέρα', 'day') : L('μέρες', 'days')}
                        </span>
                      )}
                    </span>
                  </span>
                </button>

                <button type="button" className="imp-card is-openings" data-guide="nav-openings" onClick={() => openPage('openings')}>
                  <OpeningsArt />
                  <span className="imp-card-txt">
                    <span className="imp-card-title">
                      <BookOpen size={19} aria-hidden />
                      {pageName('openings')}
                    </span>
                    <span className="imp-card-desc">
                      {L(
                        'Χτίσε ρεπερτόριο με Leela + Maia ή εξασκήσου στις δικές σου γραμμές',
                        'Build your repertoire with Leela + Maia or drill your own lines',
                      )}
                    </span>
                    <span className="imp-card-badges">
                      {openingsCount > 0 && (
                        <span className="imp-hub-pill tnum">
                          <BookOpen size={13} aria-hidden />
                          {openingsCount === 1 ? L('1 βάση', '1 database') : L(`${fmtNum(openingsCount)} βάσεις`, `${fmtNum(openingsCount)} databases`)}
                        </span>
                      )}
                    </span>
                  </span>
                </button>

                <button type="button" className="imp-card is-endgame" data-guide="nav-endgame" onClick={() => openPage('endgame')}>
                  <EndgameArt />
                  <span className="imp-card-txt">
                    <span className="imp-card-title">
                      <Crown size={19} aria-hidden />
                      {pageName('endgame')}
                    </span>
                    <span className="imp-card-desc">
                      {L(
                        'Μάθε βασικά ματ και φινάλε ή παίξε κρίσιμες θέσεις ενάντια στη μηχανή',
                        'Master essential checkmates and endgames, or play them vs engine',
                      )}
                    </span>
                    <span className="imp-card-badges">
                      <span className="imp-hub-pill tnum">
                        <GraduationCap size={13} aria-hidden />
                        {Lv('{done}/{total} μαθήματα', '{done}/{total} lessons', { done: endgameDone, total: endgameTotal })}
                      </span>
                    </span>
                  </span>
                </button>

                <button type="button" className="imp-card is-strategy" data-guide="nav-strategy" onClick={() => openPage('strategy')}>
                  <StrategyArt />
                  <span className="imp-card-txt">
                    <span className="imp-card-title">
                      <Compass size={19} aria-hidden />
                      {pageName('strategy')}
                    </span>
                    <span className="imp-card-desc">
                      {L(
                        'Σχολιασμένες παρτίδες με διαδραστικές στιγμές «τι θα έπαιζες;»',
                        'Annotated master games with interactive “what would you play?” moments',
                      )}
                    </span>
                    <span className="imp-card-badges">
                      <span className="imp-hub-pill tnum">
                        <GraduationCap size={13} aria-hidden />
                        {Lv('{done}/{total} μαθήματα', '{done}/{total} lessons', { done: strategyDone, total: strategyTotal })}
                      </span>
                    </span>
                  </span>
                </button>

                <button type="button" className="imp-card is-coords" data-guide="nav-coordinates" onClick={() => openPage('coordinates')}>
                  <CoordinatesArt />
                  <span className="imp-card-txt">
                    <span className="imp-card-title">
                      <Grid3x3 size={19} aria-hidden />
                      {pageName('coordinates')}
                    </span>
                    <span className="imp-card-desc">
                      {L(
                        'Βρες και ονόμασε τετράγωνα γρήγορα στη σκακιέρα',
                        'Find & name squares fast on the board',
                      )}
                    </span>
                    <span className="imp-card-badges">
                      {coordsBest > 0 && (
                        <span className="imp-hub-pill tnum">
                          <Trophy size={13} aria-hidden />
                          {Lv('Καλύτερο {n}', 'Best {n}', { n: coordsBest })}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {PAGES.filter((s) => visited.current.has(s)).map((s) => (
          <div key={s} className={`improve-page${s === page ? ' on' : ''}`} data-guide={`page-${s}`} role="tabpanel" aria-label={pageName(s)}>
            {s === 'openings' ? (
              <OpeningsPage active={active && s === page} slot={s === page ? slot : null} />
            ) : s === 'strategy' ? (
              <div className="subpages">
                <div className="subpages-body">
                  <GameLessons active={active && s === page} />
                </div>
              </div>
            ) : s === 'endgame' ? (
              <EndgamePage tab={tab} active={active && s === page} slot={s === page ? slot : null} />
            ) : s === 'coordinates' ? (
              <div className="tx txk tk-slotted coords-page">
                <Coordinates active={active && s === page} />
              </div>
            ) : (
              <TacticsWindow tab={tab} active={active && s === page} section="tactics" slot={s === page ? slot : null} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

type EndgameView = 'course' | 'play';

/**
 * Endgames, in two parts: (a) lessons, from basic checkmates to studies, viewed as annotated games
 * (default); (b) play against the computer ("Play the position"), with access to collection
 * drills as well. Its toggle portals cleanly into the single Improve bar so no 2nd bar stacks below.
 */
function EndgamePage({ tab, active, slot }: { tab: TacticsTab; active: boolean; slot: HTMLElement | null }) {
  const saved = useApp((s) => (s.settings?.ui as Record<string, unknown> | undefined)?.endgameView);
  const view: EndgameView = saved === 'play' ? 'play' : 'course';
  // collection drills (the former Endgames page), inside the play section
  const [exercises, setExercises] = useState(false);
  const visited = useRef(new Set<string>());
  visited.current.add(view === 'play' && exercises ? 'exercises' : view);

  const switcher = (
    <div className="imp-modes" data-guide="endgame" role="tablist" aria-label={L('Φινάλε', 'Endgames')}>
      <span className="imp-vr" aria-hidden />
      <button type="button" role="tab" aria-pressed={view === 'course'} aria-selected={view === 'course'} onClick={() => setUiLater({ endgameView: 'course' })}>
        <GraduationCap size={14} aria-hidden />
        {L('Μαθήματα φινάλε', 'Endgame lessons')}
      </button>
      <button type="button" role="tab" aria-pressed={view === 'play'} aria-selected={view === 'play'} onClick={() => (view === 'play' ? setExercises(false) : setUiLater({ endgameView: 'play' }))}>
        <Swords size={14} aria-hidden />
        {L('Παιχνίδι εναντίον του υπολογιστή', 'Play against the computer')}
      </button>
      {view === 'play' && exercises && (
        <button type="button" className="imp-back-inline" onClick={() => setExercises(false)}>
          <ArrowLeft size={14} aria-hidden />
          {L('Πίσω στις θέσεις', 'Back to the positions')}
        </button>
      )}
    </div>
  );

  return (
    <div className="subpages">
      {slot ? createPortal(switcher, slot) : null}
      {visited.current.has('course') && (
        <div className="subpages-body" hidden={view !== 'course'}>
          <EndgameCourse active={active && view === 'course'} />
        </div>
      )}
      {visited.current.has('play') && (
        <div className="subpages-body" hidden={view !== 'play' || exercises}>
          <EndgamePlay active={active && view === 'play' && !exercises} onExercises={() => setExercises(true)} />
        </div>
      )}
      {visited.current.has('exercises') && (
        <div className="subpages-body" hidden={view !== 'play' || !exercises}>
          <TacticsWindow tab={tab} active={active && view === 'play' && exercises} section="endgame" />
        </div>
      )}
    </div>
  );
}
