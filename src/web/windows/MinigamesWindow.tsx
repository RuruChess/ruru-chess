/**
 * "Minigames" in the "Play" tab: quick games with the puzzles of the main collection. The lobby has a card for each game
 * (first the race to the moon), with owls and the record; a game opens in place, and what was missed can be solved again
 * right after.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Download, Puzzle, RotateCcw, Trophy } from 'lucide-react';
import { useCommandScope, type Command } from '../commands.ts';
import { Crumb } from '../components/ui/Crumb.tsx';
import { EmptyState } from '../components/ui/EmptyState.tsx';
import { Spinner } from '../components/ui/Progress.tsx';
import { L, Lv, fmtNum } from '../i18n.ts';
import { BotAvatar } from '../play/PlayGame.tsx';
import type { Mood } from '../play/faces.tsx';
import { owl } from '../../core/play/owls.ts';
import { flightTime, type RaceLevel } from '../../core/race.ts';
import { LEVELS, NightFlight, finished, nightFlight } from '../race/NightFlight.tsx';
import { Sky } from '../race/Sky.tsx';
import { reportError, useApp } from '../store.ts';
import { tacticsApi, type RunRow } from '../tactics/api.ts';
import type { CommandsRef } from '../tactics/common.tsx';
import { readTacticsPrefs } from '../tactics/prefs.ts';
import { RUN_TITLES, RunView, type RunMode } from '../tactics/Runs.tsx';
import { SolverView, idsFeed } from '../tactics/Solver.tsx';
import { setTacticsPrefs, setUiLater, useTactics } from '../tactics/store.ts';
import '../tactics/tactics.css';
import '../play/play.css';

type GameId = RunMode | 'race';
const gameName = (g: GameId) => (g === 'race' ? nightFlight() : RUN_TITLES[g]());

const GAMES: Array<{ id: RunMode; owl: string; mood: Mood; about: () => string; record: string }> = [
  { id: 'storm', owl: 'expert', mood: 'surprised', about: () => L('3 λεπτά, όσα περισσότερα μπορείς', '3 minutes, as many as you can'), record: 'storm' },
  { id: 'streak', owl: 'attacker', mood: 'proud', about: () => L('Ένα λάθος και τελειώνει', 'One mistake and it is over'), record: 'streak' },
  { id: 'rush', owl: 'cafe', mood: 'worried', about: () => L('Τρία λάθη και τελειώνει', 'Three mistakes and it is over'), record: 'rush:3' },
];

/** `slot`: place in the row of categories for the way back out of a game (null while another category is shown). */
export function MinigamesWindow({ active, slot }: { active: boolean; slot: HTMLElement | null }) {
  const [game, setGame] = useState<GameId | null>(null);
  const [retry, setRetry] = useState<string[] | null>(null);
  const rush = useApp((s) => readTacticsPrefs(s.settings?.ui as Record<string, unknown> | undefined).rush);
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
      ) : (
        <RunView mode={game} variant={rush} onVariant={(v) => setTacticsPrefs({ rush: v })} active={active} commandsRef={commandsRef} onRetry={setRetry} />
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
  const puzzles = useTactics((s) => s.puzzles);
  const [records, setRecords] = useState<Record<string, RunRow>>({});
  useEffect(() => {
    const s = useTactics.getState();
    void s.checkPuzzles().catch(reportError);
    // (the rating chooses the level of the race)
    if (!s.ratings) void s.refresh().catch(reportError);
    tacticsApi.records().then(setRecords).catch(reportError);
  }, []);
  return (
    <div className="games">
      <h1 className="kb-title" data-guide="minigames">
        {L('Minigames', 'Minigames')}
      </h1>
      {puzzles === null ? (
        <div className="tx-center">
          <Spinner label={L('Φόρτωση', 'Loading')} />
        </div>
      ) : puzzles === 0 ? (
        <EmptyState
          icon={Puzzle}
          title={L('Τα παιχνίδια θέλουν puzzles', 'The games need puzzles')}
          action={
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setUiLater({ improvePage: 'tactics' });
                useApp.getState().activate('tactics');
              }}
            >
              <Download className="ic" aria-hidden />
              {L('Λήψη puzzles', 'Get puzzles')}
            </button>
          }
        />
      ) : (
        <div className="games-grid">
          <button type="button" className="game-hero" onClick={() => onOpen('race')}>
            <span aria-hidden>
              <Sky flyers={ON_THE_WAY} flying />
            </span>
            <span className="game-hero-txt">
              <span className="game-name">{nightFlight()}</span>
              <span className="game-about">{L('Λύσε puzzles και φτάσε πρώτα στο φεγγάρι, με αντίπαλο το ρεκόρ σου', 'Solve puzzles and race to the moon against your own record')}</span>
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
          </button>
          {GAMES.map((g) => {
            const best = records[g.record];
            return (
              <button key={g.id} type="button" className="game-card" onClick={() => onOpen(g.id)}>
                <BotAvatar bot={owl(g.owl)} mood={g.mood} />
                <span className="game-name">{RUN_TITLES[g.id]()}</span>
                <span className="game-about">{g.about()}</span>
                {best && (
                  <span className="owl-score tnum">
                    <Trophy className="ic ic-sm" aria-hidden />
                    {Lv('Ρεκόρ {n}', 'Record {n}', { n: fmtNum(best.score) })}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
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
