/**
 * "Rounds" page of a Swiss tournament: the rounds strip, the pairings of the chosen round with their results, the
 * players without a game, and the next pairing. The games are played on real boards; here only the result is entered.
 */
import { useEffect, useState } from 'react';
import { Check, ChevronRight, Info, MoreHorizontal, Undo2 } from 'lucide-react';
import { missingResult, pairPlan, type PairChoice } from '../../core/tournament/assist.ts';
import { completedRounds, standings } from '../../core/tournament/standings.ts';
import type { Result, TournamentState } from '../../core/tournament/types.ts';
import { ContextMenu, type MenuItem } from '../components/ui.tsx';
import { L, Lv } from '../i18n.ts';
import { PairingDialog } from './PairingDialog.tsx';
import type { TourCtx } from './store.ts';
import { half, pointsText, resultLabel } from './texts.ts';

const nameOf = (s: TournamentState, id: number) => s.players.find((p) => p.id === id)?.name ?? '';

/** Colour circle: white or black. */
export const Sw = ({ white }: { white: boolean }) => <i className={`tour-sw${white ? '' : ' b'}`} aria-hidden />;

/** Rank 1 to 3 as a medal, the others as a number. */
export const Medal = ({ rank }: { rank: number }) => (rank <= 3 ? <span className={`tour-medal m${rank}`}>{rank}</span> : <>{rank}</>);

/** The three results of a played game; a click on the chosen one does nothing. */
export function ResultPick({ value, onPick, sm }: { value: Result | null; onPick: (r: Result) => void; sm?: boolean }) {
  const opts: [Result, string, string][] = [
    ['1-0', '1-0', L('Κέρδισαν τα Λευκά', 'White won')],
    ['1/2', '½', L('Ισοπαλία', 'Draw')],
    ['0-1', '0-1', L('Κέρδισαν τα Μαύρα', 'Black won')],
  ];
  return (
    <span className={`tour-res${sm ? ' sm' : ''}`} role="group" aria-label={L('Αποτέλεσμα', 'Result')}>
      {opts.map(([r, label, title]) => (
        <button key={r} type="button" title={title} aria-pressed={value === r} onClick={() => value !== r && onPick(r)}>
          {label}
        </button>
      ))}
    </span>
  );
}

/** Menu of one game: the results of a game that was not played, and clearing the result. */
export function gameMenu(result: Result | null, set: (r: Result | null) => void): MenuItem[] {
  const ff = (r: Result, label: string): MenuItem => ({ label, shortcut: resultLabel(r), checked: result === r, onClick: () => set(r) });
  return [
    { label: L('Δεν παίχτηκε', 'Not played'), heading: true },
    ff('+-', L('Δεν ήρθαν τα Μαύρα', 'Black did not come')),
    ff('-+', L('Δεν ήρθαν τα Λευκά', 'White did not come')),
    ff('--', L('Δεν ήρθε κανείς', 'Neither came')),
    { label: '', separator: true },
    { label: L('Καθάρισε το αποτέλεσμα', 'Clear the result'), disabled: result === null, onClick: () => set(null) },
  ];
}

export function RoundView({ ctx }: { ctx: TourCtx }) {
  const s = ctx.doc.state;
  const n = s.rounds.length;
  const R = s.settings.rounds;
  const [pick, setPick] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; board: number } | null>(null);
  const [plan, setPlan] = useState<PairChoice | null>(null);
  // a new pairing (or one cancelled) shows the last round
  useEffect(() => setPick(null), [n]);
  const sel = pick !== null && pick <= n ? pick : n;
  const missing = missingResult(s);

  const pairNext = () => {
    const p = pairPlan(s);
    if (p.kind === 'ok' || p.kind === 'error') ctx.act({ op: 'nextRound' });
    else setPlan(p);
  };
  const next =
    n < R ? (
      <button
        type="button"
        className="kb-btn primary"
        disabled={missing !== null}
        title={missing ? Lv('Πέρασε όλα τα αποτελέσματα του γύρου {n}', 'Enter every result of round {n}', { n: missing.round }) : undefined}
        onClick={pairNext}
      >
        {Lv('Ζευγάρια γύρου {n}', 'Pairings of round {n}', { n: n + 1 })}
        <ChevronRight aria-hidden />
      </button>
    ) : null;
  const dialog = plan && <PairingDialog ctx={ctx} plan={plan} onClose={() => setPlan(null)} />;

  if (n === 0) {
    return (
      <section className="kb-card tour-cardb">
        <p className="tour-note">{L('Δεν έχουν βγει ζευγάρια ακόμα.', 'There are no pairings yet.')}</p>
        <div>{next}</div>
        {dialog}
      </section>
    );
  }

  const round = s.rounds[sel - 1];
  const before = new Map(standings(s, sel - 1).map((x) => [x.player, x.points]));
  const done = round.games.filter((g) => g.result !== null).length;
  const k = completedRounds(s);
  const table = standings(s, k);
  const set = (board: number, r: Result | null) => ctx.act({ op: 'setResult', ref: { round: sel, board }, result: r });
  const player = (id: number, white: boolean, right: boolean) => (
    <span className={`tour-pl${right ? ' r' : ''}`}>
      {!right && <Sw white={white} />}
      <span className="tour-pn">{nameOf(s, id)}</span>
      <span className="tour-pts">{half(before.get(id) ?? 0)}</span>
      {right && <Sw white={white} />}
    </span>
  );
  // without a game: byes and absences of the round, players who came later, players who withdrew
  const away: { id: number; tag: string; cls: string; note?: string }[] = [
    ...round.byes
      .filter((b) => b.kind !== 'rest')
      .map((b) =>
        b.kind === 'pab'
          ? { id: b.player, tag: Lv('Ρεπό · {p}', 'Bye · {p}', { p: pointsText(b.points) }), cls: 'plain', note: L('μονός αριθμός παικτών', 'odd number of players') }
          : { id: b.player, tag: Lv('Απουσία · {p}', 'Absent · {p}', { p: pointsText(b.points) }), cls: 'warn', note: L('δηλώθηκε πριν από τον γύρο', 'announced before the round') },
      ),
    ...s.players
      .filter((p) => p.joined > sel)
      .map((p) => ({ id: p.id, tag: Lv('Μπήκε από τον γύρο {j} · {p}', 'Joined from round {j} · {p}', { j: p.joined, p: pointsText(s.settings.latePoints) }), cls: 'plain' })),
    ...s.players
      .filter((p) => p.withdrawn !== undefined && p.withdrawn < sel && p.joined <= sel)
      .map((p) => ({ id: p.id, tag: Lv('Αποχώρηση · {p}', 'Withdrew · {p}', { p: pointsText(0) }), cls: 'danger' })),
  ];
  const last = sel === n;
  const started = round.games.some((g) => g.result !== null);
  const date = ctx.doc.meta.dates[sel] ?? '';

  return (
    <div className="tour-grid-r">
      <section className="kb-card">
        <div className="kb-card-h tour-rhead">
          <div className="tour-rstrip" role="group" aria-label={L('Γύρος', 'Round')}>
            <span className="tour-muted small">{L('Γύρος', 'Round')}</span>
            {Array.from({ length: R }, (_, i) => i + 1).map((i) => {
              if (i > n)
                return (
                  <span key={i} className="tour-rchip fut" title={L('Δεν έχει ζευγάρια ακόμα', 'Not paired yet')}>
                    {i}
                  </span>
                );
              const complete = s.rounds[i - 1].games.every((g) => g.result !== null);
              return (
                <button key={i} type="button" className={`tour-rchip${complete ? ' done' : ''}`} aria-pressed={i === sel} onClick={() => setPick(i)}>
                  {complete && i !== sel && <Check aria-hidden />}
                  {i}
                </button>
              );
            })}
          </div>
          <div className="tour-inrow end">
            <div className="tour-prog">
              <span>{Lv('{k} από {m} αποτελέσματα', '{k} of {m} results', { k: done, m: round.games.length })}</span>
              <span className={`kb-bar${done === round.games.length ? ' ok' : ''}`}>
                <i style={{ width: `${round.games.length ? (100 * done) / round.games.length : 100}%` }} />
              </span>
            </div>
            {last && next}
          </div>
        </div>
        <div className="tour-sep" />
        <div className="tour-tw">
          <table className="tour-t">
            <thead>
              <tr>
                <th>{L('Σκ.', 'Bd.')}</th>
                <th className="r">{L('Λευκά', 'White')}</th>
                <th className="c">{L('Αποτέλεσμα', 'Result')}</th>
                <th>{L('Μαύρα', 'Black')}</th>
              </tr>
            </thead>
            <tbody>
              {round.games.map((g, i) => (
                <tr key={i}>
                  <td className="tour-bn">{i + 1}</td>
                  <td className="r">{player(g.white, true, true)}</td>
                  <td className="c nowrap">
                    {g.result === null || g.result === '1-0' || g.result === '0-1' || g.result === '1/2' ? (
                      <ResultPick value={g.result} onPick={(r) => set(i + 1, r)} />
                    ) : (
                      <span className="kb-pill warn tour-ff" title={L('Δεν παίχτηκε', 'Not played')}>
                        {resultLabel(g.result)}
                      </span>
                    )}
                    <button
                      type="button"
                      className="kb-btn icon ghost tour-more"
                      aria-label={Lv('Περισσότερα για τη σκακιέρα {n}', 'More for board {n}', { n: i + 1 })}
                      title={L('Περισσότερα', 'More')}
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setMenu({ x: r.right - 240, y: r.bottom + 4, board: i + 1 });
                      }}
                    >
                      <MoreHorizontal aria-hidden />
                    </button>
                  </td>
                  <td>{player(g.black, false, false)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {away.length > 0 && (
          <>
            <div className="tour-sep" />
            <div className="tour-byes">
              <span className="tour-muted small b">{L('Χωρίς παρτίδα σε αυτόν τον γύρο', 'No game in this round')}</span>
              {away.map((a) => (
                <div key={a.id} className="tour-bye">
                  <b>{nameOf(s, a.id)}</b>
                  <span className="tour-pts">{half(before.get(a.id) ?? 0)}</span>
                  <span className={`kb-pill ${a.cls}`}>{a.tag}</span>
                  {a.note && <span className="tour-muted small">{a.note}</span>}
                </div>
              ))}
            </div>
          </>
        )}
        <div className="tour-rfoot">
          {last && (
            <button
              type="button"
              className="kb-btn ghost"
              disabled={started}
              title={L('Μόνο όσο ο γύρος δεν έχει κανένα αποτέλεσμα', 'Only while the round has no result')}
              onClick={() => ctx.act({ op: 'undoRound' })}
            >
              <Undo2 aria-hidden />
              {L('Ακύρωση ζευγαριών', 'Cancel the pairings')}
            </button>
          )}
          <label className="tour-date">
            {L('Ημέρα', 'Day')}
            <input className="kb-input" type="date" value={date} onChange={(e) => e.target.value && ctx.act({ op: 'setDate', round: sel, date: e.target.value })} />
          </label>
          <span className="tour-grow" />
          {last && n < R && missing && <span className="tour-muted small">{Lv('Πέρασε όλα τα αποτελέσματα του γύρου {n}.', 'Enter every result of round {n}.', { n: missing.round })}</span>}
          {last && n >= R && missing === null && <span className="kb-pill ok">{L('Το τουρνουά τελείωσε', 'The tournament is over')}</span>}
          {last && next}
        </div>
      </section>
      <div className="tour-stack">
        <section className="kb-card">
          <div className="kb-card-h">
            <h2>{k ? Lv('Κατάταξη μετά τον γύρο {n}', 'Standings after round {n}', { n: k }) : L('Κατάταξη', 'Standings')}</h2>
            <button type="button" className="kb-link" onClick={() => ctx.go('standings')}>
              {L('Όλη', 'All')}
              <ChevronRight size={14} aria-hidden />
            </button>
          </div>
          {k === 0 ? (
            <p className="tour-note pad">{L('Βγαίνει μόλις περαστούν όλα τα αποτελέσματα του γύρου 1.', 'It comes once every result of round 1 is in.')}</p>
          ) : (
            <ol className="tour-mini">
              {table.slice(0, 10).map((x) => (
                <li key={x.player}>
                  <span className="rk">
                    <Medal rank={x.rank} />
                  </span>
                  <span className="tour-pn">{nameOf(s, x.player)}</span>
                  <b>{half(x.points)}</b>
                </li>
              ))}
            </ol>
          )}
        </section>
        <div className="kb-callout tour-info">
          <Info size={16} aria-hidden />
          <span>
            {L(
              'Οι παρτίδες παίζονται σε πραγματικές σκακιέρες. Εδώ πατάς μόνο το αποτέλεσμα. Για να διορθώσεις έναν παλιό γύρο, διάλεξέ τον πάνω αριστερά: αλλάζει η κατάταξη, όχι τα ζευγάρια που βγήκαν.',
              'The games are played on real boards. Here you only enter the result. To correct an earlier round, choose it at the top left: the standings change, not the pairings already made.',
            )}
          </span>
        </div>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={gameMenu(round.games[menu.board - 1]?.result ?? null, (r) => set(menu.board, r))}
          onClose={() => setMenu(null)}
        />
      )}
      {dialog}
    </div>
  );
}
