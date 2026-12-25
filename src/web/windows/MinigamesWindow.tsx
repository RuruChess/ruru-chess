/**
 * "Minigames" in the "Play" tab: Ruru's 3 signature owl games:
 * (a) Night Flight (multi-player Owl Tactics Race with friends or solo)
 * (b) Wise Owl (live 4-option / find-the-move chess quiz with private trial board)
 * (c) Blindfold Chess (play the 16 owl bots without pieces or without a board, with speech & voice input)
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, EyeOff, Feather, Link2, Radio, RotateCcw, Trophy, Users } from 'lucide-react';
import { useCommandScope, type Command } from '../commands.ts';
import { Crumb } from '../components/ui/Crumb.tsx';
import { EmptyState } from '../components/ui/EmptyState.tsx';
import { L } from '../i18n.ts';
import { playServer } from '../online/server.ts';
import { BotAvatar } from '../play/PlayGame.tsx';
import { owl } from '../../core/play/owls.ts';
import { flightTime, type RaceLevel } from '../../core/race.ts';
import { LEVELS, NightFlight, finished, nightFlight } from '../race/NightFlight.tsx';
import { Sky } from '../race/Sky.tsx';
import { wiseOwl } from '../share/Quiz.tsx';
import { accountOf } from '../social/social.ts';
import { reportError, useApp } from '../store.ts';
import { tacticsApi, type RunRow } from '../tactics/api.ts';
import type { CommandsRef } from '../tactics/common.tsx';
import { SolverView, idsFeed } from '../tactics/Solver.tsx';
import { useTactics } from '../tactics/store.ts';
import { BotsWindow } from './BotsWindow.tsx';
import '../tactics/tactics.css';
import '../play/play.css';

type GameId = 'race' | 'quiz' | 'blindfold';
const blindfoldChess = () => L('Τυφλό Σκάκι', 'Blindfold Chess');
const gameName = (g: GameId) => (g === 'race' ? nightFlight() : g === 'quiz' ? wiseOwl() : blindfoldChess());

/** Extracts an 8-char shared analysis room id from a link (".../a/abcdefgh") or raw code ("abcd efgh"). */
function parseQuizLink(input: string): string | null {
  const s = input.trim();
  const urlMatch = /\/a\/([a-z2-9]{8})(?:[/?#]|$)/i.exec(s);
  if (urlMatch) return urlMatch[1].toLowerCase();
  const clean = s.toLowerCase().replace(/[\s-]+/g, '');
  return /^[a-z2-9]{8}$/.test(clean) ? clean : null;
}

/** `slot`: place in the row of categories for the way back out of a game (null while another category is shown). */
export function MinigamesWindow({ active, slot }: { active: boolean; slot: HTMLElement | null }) {
  const [game, setGame] = useState<GameId | null>(null);
  const [retry, setRetry] = useState<string[] | null>(null);
  const commandsRef = useRef<() => Command[]>(() => []);
  useCommandScope('minigames', active, () => commandsRef.current());
  const home = () => {
    setGame(null);
    setRetry(null);
  };
  return (
    <div className="tx txk tk-slotted">
      {game && slot && createPortal(<Crumb home={L('Minigames', 'Minigames')} here={gameName(game)} onHome={home} />, slot)}
      {!game ? (
        <Lobby onOpen={setGame} />
      ) : retry ? (
        <Retry ids={retry} active={active} commandsRef={commandsRef} onBack={() => setRetry(null)} />
      ) : game === 'race' ? (
        <NightFlight active={active} commandsRef={commandsRef} onRetry={setRetry} />
      ) : game === 'quiz' ? (
        <WiseOwlEntry />
      ) : (
        <BotsWindow active={active} blindfoldPreset />
      )}
    </div>
  );
}

/** The owls of the picture on the card of the race. */
const ON_THE_WAY = [
  { id: 'a', owl: 'chick', at: 0.12 },
  { id: 'b', owl: 'attacker', at: 0.62 },
  { id: 'c', owl: 'full', at: 0.88 },
  { id: 'd', owl: 'student', at: 0.34 },
  { id: 'e', owl: 'endgame', at: 0.74 },
].map((f) => ({ ...f, name: '', mood: 'happy' as const }));

function Lobby({ onOpen }: { onOpen: (id: GameId) => void }) {
  const [records, setRecords] = useState<Record<string, RunRow>>({});
  useEffect(() => {
    const s = useTactics.getState();
    void s.checkPuzzles().catch(() => {});
    if (!s.ratings) void s.refresh().catch(() => {});
    tacticsApi.records().then(setRecords).catch(reportError);
  }, []);

  return (
    <div className="games">
      <h1 className="kb-title" data-guide="minigames">
        {L('Minigames', 'Minigames')}
      </h1>
      <div className="games-grid">
        <button type="button" className="game-hero" onClick={() => onOpen('race')}>
          <span aria-hidden>
            <Sky flyers={ON_THE_WAY} flying />
          </span>
          <span className="game-hero-txt">
            <span className="game-name">{nightFlight()}</span>
            <span className="game-about">
              {L(
                'Αγώνας τακτικών με φίλους (2 έως 12 παίκτες) ή σόλο: λύσε τις ίδιες ασκήσεις και φτάσε πρώτος στο φεγγάρι',
                'Live tactics race with friends (2 to 12 players) or solo: solve the same puzzles and reach the moon first',
              )}
            </span>
            <span className="game-hero-tags">
              <span className="owl-score">
                <Users className="ic ic-sm" aria-hidden />
                {L('Με φίλους & Σόλο', 'With friends & Solo')}
              </span>
              {(Object.keys(LEVELS) as RaceLevel[]).map((v) => {
                const best = finished(records[`race:${v}`]);
                return (
                  best && (
                    <span key={v} className="owl-score tnum">
                      <Trophy className="ic ic-sm" aria-hidden />
                      {LEVELS[v]()} {flightTime(best.ms!)}
                    </span>
                  )
                );
              })}
            </span>
          </span>
        </button>

        <button type="button" className="game-card" onClick={() => onOpen('quiz')}>
          <BotAvatar bot={owl('oracle')} mood="happy" />
          <span className="game-name">{wiseOwl()}</span>
          <span className="game-about">
            {L(
              'Ζωντανό σκακιστικό quiz με 4 επιλογές και ιδιωτική σκακιέρα δοκιμών για φίλους ή μάθημα',
              'Live chess quiz with 4 options and a private trial board for friends or lessons',
            )}
          </span>
          <span className="owl-score">
            <Feather className="ic ic-sm" aria-hidden />
            {L('4 επιλογές · Ιδιωτική σκακιέρα', '4 options · Private trial board')}
          </span>
        </button>

        <button type="button" className="game-card" onClick={() => onOpen('blindfold')}>
          <BotAvatar bot={owl('master')} mood="calm" />
          <span className="game-name">{blindfoldChess()}</span>
          <span className="game-about">
            {L(
              'Παίξε χωρίς κομμάτια ή χωρίς σκακιέρα ενάντια στις 16 κουκουβάγιες, με εκφώνηση και φωνητικές κινήσεις',
              'Play without pieces or without a board against the 16 owls, with spoken moves and voice input',
            )}
          </span>
          <span className="owl-score">
            <EyeOff className="ic ic-sm" aria-hidden />
            {L('Άδεια σκακιέρα · Χωρίς σκακιέρα', 'No pieces · No board')}
          </span>
        </button>
      </div>
    </div>
  );
}

/** Direct launcher for Wise Owl live chess quiz: starts a new quiz room, opens in active Shared Analysis, or joins by link/code. */
function WiseOwlEntry() {
  const ui = useApp((s) => (s.settings?.ui ?? {}) as Record<string, unknown>);
  const shareOpen = useApp((s) => s.shareSessionOpen);
  const launchShareQuiz = useApp((s) => s.launchShareQuiz);
  const [joinInput, setJoinInput] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const playerName = () =>
    accountOf(ui)?.name || (((ui.friend as { name?: string } | undefined)?.name ?? '') as string).trim() || L('Φίλος', 'Friend');

  const join = () => {
    setErr(null);
    const id = parseQuizLink(joinInput);
    if (!id) {
      setErr(L('Λάθος link ή κωδικός δωματίου (8 γράμματα και ψηφία).', 'Invalid room link or code (8 letters and digits).'));
      return;
    }
    launchShareQuiz({ mode: 'join', server: playServer(ui), id, name: playerName() });
  };

  return (
    <div className="games">
      <div className="panel quiz-launch">
        <div className="quiz-launch-head">
          <BotAvatar bot={owl('oracle')} large mood="happy" />
          <div>
            <h1 className="kb-title">{wiseOwl()}</h1>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              {L(
                'Φτιάξε γρήγορα ερώτηση με 4 επιλογές ή εύρεση κίνησης από οποιαδήποτε θέση ή από τα Τακτικά. Οι φίλοι μπαίνουν με link χωρίς λογαριασμό και δοκιμάζουν κινήσεις σε ιδιωτική σκακιέρα χωρίς μηχανή.',
                'Create a 4-option or find-the-move question from any position or from Tactics. Friends join with a link and no account, and try lines on a private trial board with no engine.',
              )}
            </p>
          </div>
        </div>

        <div className="quiz-launch-actions">
          {shareOpen ? (
            <>
              <button type="button" className="btn btn-primary btn-lg" onClick={() => launchShareQuiz({ mode: 'host' })}>
                <Feather className="ic" aria-hidden />
                {L('Άνοιξε Quiz στην ενεργή Κοινή Ανάλυση', 'Open Quiz in active Shared Analysis')}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => launchShareQuiz({ mode: 'new' })}>
                <Radio className="ic ic-sm" aria-hidden />
                {L('Νέο δωμάτιο Quiz', 'New Quiz room')}
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary btn-lg" onClick={() => launchShareQuiz({ mode: 'new' })}>
              <Feather className="ic" aria-hidden />
              {L('Ξεκίνα δωμάτιο Quiz', 'Start Quiz room')}
            </button>
          )}
        </div>

        <div className="quiz-launch-join">
          <span className="faint small">{L('Ή μπες σε υπάρχον δωμάτιο Quiz:', 'Or join an existing Quiz room:')}</span>
          <div className="race-join-row">
            <input
              className="input"
              value={joinInput}
              placeholder={L('Link ή κωδικός δωματίου (π.χ. abcd efgh)', 'Room link or code (e.g. abcd efgh)')}
              onChange={(e) => {
                setJoinInput(e.target.value);
                setErr(null);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') join();
              }}
            />
            <button type="button" className="btn btn-secondary" disabled={!joinInput.trim()} onClick={join}>
              <Link2 className="ic ic-sm" aria-hidden />
              {L('Μπες', 'Join')}
            </button>
          </div>
          {err && <p className="tx-type-err">{err}</p>}
        </div>

        <p className="faint small" style={{ margin: 0 }}>
          {L(
            'Η Σοφή κουκουβάγια παραμένει επίσης διαθέσιμη μέσα σε κάθε Κοινή ανάλυση για καθηγητές και μαθήματα.',
            'Wise Owl also stays available inside every Shared Analysis room for teachers and lessons.',
          )}
        </p>
      </div>
    </div>
  );
}

/** What was missed in a game, once more and without a clock. */
function Retry({ ids, active, commandsRef, onBack }: { ids: string[]; active: boolean; commandsRef: CommandsRef; onBack: () => void }) {
  const feed = useMemo(() => idsFeed(`again-${ids.join()}`, ids), [ids]);
  return (
    <SolverView
      feed={feed}
      mode="replay"
      active={active}
      commandsRef={commandsRef}
      empty={
        <EmptyState
          icon={RotateCcw}
          title={L('Τα ξαναέλυσες όλα', 'You went through them all')}
          action={
            <button type="button" className="btn btn-primary" onClick={onBack}>
              {L('Πίσω στο παιχνίδι', 'Back to the game')}
            </button>
          }
        />
      }
      side={() => (
        <div className="panel tx-stats">
          <p className="faint tx-note">{L('Δεν αλλάζει ο βαθμός σου.', 'Your rating does not change.')}</p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
            <ArrowLeft className="ic" aria-hidden />
            {L('Πίσω στο παιχνίδι', 'Back to the game')}
          </button>
        </div>
      )}
    />
  );
}
