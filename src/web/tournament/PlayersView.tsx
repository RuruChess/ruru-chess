/**
 * "Players" page of a Swiss or round-robin tournament: who plays, who will be away in a round, who withdrew, and a
 * player who comes later. Swiss: after withdrawals and absences it checks that every round can still be paired.
 * Round-robin: an absence loses that round's game by forfeit, and a new player comes only before the first result.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Info, Trash2, TriangleAlert, UserPlus } from 'lucide-react';
import { fewerRounds } from '../../core/tournament/assist.ts';
import { cleanName, nameKey } from '../../core/tournament/names.ts';
import { lastEnteredRound, standings, standingsRound } from '../../core/tournament/standings.ts';
import { canFinish } from '../../core/tournament/swiss.ts';
import type { Player, TournamentState } from '../../core/tournament/types.ts';
import { L, Lv } from '../i18n.ts';
import { MAX_NAME } from './NameAdd.tsx';
import type { TourCtx } from './store.ts';
import { half } from './texts.ts';

/**
 * Rounds an absence can be announced for. Swiss: the rounds not paired yet (from the player's first round).
 * Round-robin: the rounds whose game has no result from the organizer (a forfeit given on its own can change).
 */
function awayRounds(s: TournamentState, player: Player): number[] {
  if (s.format === 'rr') {
    return s.rounds.flatMap((r, i) => (r.games.some((g) => (g.white === player.id || g.black === player.id) && (g.result === null || g.auto)) ? [i + 1] : []));
  }
  const first = Math.max(s.rounds.length + 1, player.joined);
  return Array.from({ length: Math.max(0, s.settings.rounds - first + 1) }, (_, i) => first + i);
}

/** "Will be away" for one player: the round and (Swiss) the points for it. */
function AwayPop({ ctx, player, onClose }: { ctx: TourCtx; player: Player; onClose: () => void }) {
  const s = ctx.doc.state;
  const rr = s.format === 'rr';
  const [rev0] = useState(ctx.doc.rev);
  const rounds = awayRounds(s, player);
  const had = (r: number) => s.absences.find((a) => a.player === player.id && a.round === r);
  const [round, setRound] = useState(() => rounds.find((r) => had(r)) ?? rounds[0]);
  const [points, setPoints] = useState<0 | 0.5>(had(round)?.points ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // the popover's own button (in the same wrapper) toggles it
    const out = (e: MouseEvent) => !ref.current?.parentElement?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const t = setTimeout(() => window.addEventListener('mousedown', out), 0);
    window.addEventListener('keydown', key);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousedown', out);
      window.removeEventListener('keydown', key);
    };
  }, [onClose]);
  const send = (p: 0 | 0.5 | null) => {
    setBusy(true);
    void ctx.change({ op: 'absent', player: player.id, round, points: p }, rev0).then((e) => {
      if (!e) onClose();
      else {
        setError(e);
        setBusy(false);
      }
    });
  };
  return (
    <div ref={ref} className="tour-pop" role="dialog" aria-label={Lv('Θα λείπει: {name}', 'Will be away: {name}', { name: player.name })}>
      <h3>{Lv('Θα λείπει: {name}', 'Will be away: {name}', { name: player.name })}</h3>
      <label className="tour-row2">
        <span>{L('Στον γύρο', 'In round')}</span>
        <select
          className="kb-input"
          value={round}
          onChange={(e) => {
            const r = Number(e.target.value);
            setRound(r);
            setPoints(had(r)?.points ?? 0);
          }}
        >
          {rounds.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </label>
      {!rr && (
        <div className="tour-row2">
          <span>{L('Βαθμοί για τον γύρο', 'Points for the round')}</span>
          <div className="kb-sgc tour-sgc-sm" role="group" aria-label={L('Βαθμοί για τον γύρο', 'Points for the round')}>
            <button type="button" aria-pressed={points === 0} onClick={() => setPoints(0)}>
              0
            </button>
            <button type="button" aria-pressed={points === 0.5} onClick={() => setPoints(0.5)}>
              ½
            </button>
          </div>
        </div>
      )}
      <p className="tour-note">
        {rr
          ? L('Η παρτίδα αυτού του γύρου χάνεται χωρίς να παιχτεί (forfeit). Ο αντίπαλος παίρνει τον βαθμό.', "This round's game is lost without being played (forfeit). The opponent gets the point.")
          : L('Δεν μπαίνει στα ζευγάρια αυτού του γύρου και κρατά το δικαίωμα στο ρεπό.', 'Not paired in this round, and can still get the bye.')}
      </p>
      {error && <p className="tour-ferr">{error}</p>}
      <div className="tour-inrow">
        {had(round) && (
          <button type="button" className="kb-btn sm ghost tour-danger" disabled={busy} onClick={() => send(null)}>
            <Trash2 aria-hidden />
            {L('Αφαίρεση', 'Remove')}
          </button>
        )}
        <span className="tour-grow" />
        <button type="button" className="kb-btn sm" onClick={onClose}>
          {L('Άκυρο', 'Cancel')}
        </button>
        <button type="button" className="kb-btn sm primary" disabled={busy} onClick={() => send(rr ? 0 : points)}>
          {L('Αποθήκευση', 'Save')}
        </button>
      </div>
    </div>
  );
}

/**
 * A player who comes later. Swiss: plays from the next round; the rounds before give the late points. Round-robin:
 * only before the first result, and the schedule of every round is made again.
 */
function AddPlayer({ ctx }: { ctx: TourCtx }) {
  const s = ctx.doc.state;
  const rr = s.format === 'rr';
  const n = s.rounds.length;
  const [name, setName] = useState('');
  const [rating, setRating] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const clean = cleanName(name);
  const dup = clean ? s.players.find((p) => nameKey(p.name) === nameKey(clean)) : undefined;
  const r = rating.trim() === '' ? undefined : Number(rating);
  const badRating = r !== undefined && !(Number.isInteger(r) && r >= 0 && r <= 4000);
  const full = rr ? lastEnteredRound(s) > 0 : n >= s.settings.rounds;
  const add = () => {
    if (!clean || dup || badRating || full) return;
    setBusy(true);
    setError('');
    void ctx.change({ op: 'addPlayer', player: { name: clean, ...(r !== undefined ? { rating: r } : {}) } }).then((e) => {
      setBusy(false);
      if (e) setError(e);
      else {
        setName('');
        setRating('');
      }
    });
  };
  const late = half(s.settings.latePoints);
  return (
    <section className="kb-card">
      <div className="kb-card-h">
        <h2>{L('Πρόσθεσε παίκτη', 'Add a player')}</h2>
      </div>
      <div className="tour-cardb">
        <label className="kb-field">
          {L('Όνομα', 'Name')}
          <input
            className={`kb-input${dup ? ' bad' : ''}`}
            value={name}
            maxLength={MAX_NAME}
            disabled={full}
            placeholder={L('π.χ. Ιωάννα', 'e.g. Joanna')}
            aria-invalid={dup ? true : undefined}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
          />
        </label>
        <div className="tour-addp">
          <label className="kb-field">
            Rating
            <input className={`kb-input${badRating ? ' bad' : ''}`} inputMode="numeric" value={rating} disabled={full} placeholder={L('προαιρετικό', 'optional')} onChange={(e) => setRating(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          </label>
          <button type="button" className="kb-btn" disabled={full || busy || !clean || Boolean(dup) || badRating} onClick={add}>
            <UserPlus aria-hidden />
            {L('Πρόσθεσε', 'Add')}
          </button>
        </div>
        {dup && (
          <p className="tour-ferr">
            {Lv('Το «{name}» υπάρχει ήδη. Γράψε κάτι που τα ξεχωρίζει, π.χ. «{name} Κ.».', '“{name}” is already there. Write something that tells them apart, e.g. “{name} K.”.', { name: dup.name })}
          </p>
        )}
        {error && <p className="tour-ferr">{error}</p>}
        <p className="tour-note">
          {rr
            ? full
              ? L(
                  'Νέος παίκτης μπαίνει μόνο πριν από το πρώτο αποτέλεσμα, γιατί το πρόγραμμα όλων των γύρων βγαίνει από την αρχή.',
                  'A new player can join only before the first result, because the schedule of every round is made at the start.',
                )
              : L('Το πρόγραμμα όλων των γύρων βγαίνει ξανά από την αρχή. Ίδιο όνομα με άλλον παίκτη δεν γίνεται δεκτό.', 'The schedule of every round is made again. A name another player already has is not accepted.')
            : full
              ? L('Όλοι οι γύροι έχουν ζευγάρια, οπότε νέος παίκτης δεν μπαίνει πια.', 'Every round is paired, so a new player can no longer join.')
              : n === 0
                ? L('Παίζει από τον γύρο 1. Ίδιο όνομα με άλλον παίκτη δεν γίνεται δεκτό.', 'Plays from round 1. A name another player already has is not accepted.')
                : n === 1
                  ? Lv('Παίζει από τον γύρο 2. Για τον γύρο 1 παίρνει {p} (ρύθμιση του τουρνουά). Ίδιο όνομα με άλλον παίκτη δεν γίνεται δεκτό.', 'Plays from round 2. For round 1 they get {p} (tournament setting). A name another player already has is not accepted.', { p: late })
                  : Lv(
                      'Παίζει από τον γύρο {n}. Για τους γύρους 1 έως {m} παίρνει {p} στον καθένα (ρύθμιση του τουρνουά). Ίδιο όνομα με άλλον παίκτη δεν γίνεται δεκτό.',
                      'Plays from round {n}. For rounds 1 to {m} they get {p} each (tournament setting). A name another player already has is not accepted.',
                      { n: n + 1, m: n, p: late },
                    )}
        </p>
      </div>
    </section>
  );
}

export function PlayersView({ ctx }: { ctx: TourCtx }) {
  const s = ctx.doc.state;
  const rr = s.format === 'rr';
  // a round-robin ended early takes no more changes until it goes on again
  const ended = s.ended !== undefined;
  const n = s.rounds.length;
  const R = s.settings.rounds;
  const [away, setAway] = useState<number | null>(null);
  // "stay with R rounds": hidden until the players, absences or rounds change
  const key = JSON.stringify([R, s.absences, s.players.map((p) => p.withdrawn ?? null)]);
  const [kept, setKept] = useState('');
  const check = useMemo(() => {
    if (s.format !== 'swiss' || s.rounds.length >= s.settings.rounds) return null;
    const f = canFinish(s);
    return f === 'yes' ? null : { f, k: fewerRounds(s) };
  }, [s]);
  const k = standingsRound(s);
  const points = new Map(standings(s, k).map((x) => [x.player, x.points]));
  const players = [...s.players].sort((a, b) => a.seedNo - b.seedNo);

  const status = (p: Player) => {
    if (p.withdrawn !== undefined) {
      return (
        <span className="tour-status">
          <span className="kb-pill danger">{p.withdrawn ? Lv('Αποχώρηση μετά τον γύρο {n}', 'Withdrew after round {n}', { n: p.withdrawn }) : L('Αποχώρηση πριν από τον γύρο 1', 'Withdrew before round 1')}</span>
          {!ended && (
            <button type="button" className="kb-link" onClick={() => ctx.act({ op: 'withdraw', player: p.id, lastRound: null })}>
              {L('Αναίρεση', 'Undo')}
            </button>
          )}
        </span>
      );
    }
    const abs = s.absences.filter((a) => a.player === p.id).sort((a, b) => a.round - b.round);
    return (
      <span className="tour-status">
        {abs.length === 0 && (
          <>
            <i className="kb-dot on" aria-hidden />
            {L('Παίζει', 'Playing')}
          </>
        )}
        {p.joined > 1 && <span className="tour-muted small">{Lv('μπήκε από τον γύρο {n}', 'joined from round {n}', { n: p.joined })}</span>}
        {abs.map((a) => (
          <span key={a.round} className="kb-pill warn">
            {rr
              ? a.round <= k
                ? Lv('Λείπει στον γύρο {n} · χάνει με forfeit', 'Absent in round {n} · lost by forfeit', { n: a.round })
                : Lv('Θα λείπει στον γύρο {n} · χάνει με forfeit', 'Will be away in round {n} · lost by forfeit', { n: a.round })
              : a.round <= n
                ? Lv('Λείπει στον γύρο {n} · {p}', 'Absent in round {n} · {p}', { n: a.round, p: half(a.points) })
                : Lv('Θα λείπει στον γύρο {n} · {p}', 'Will be away in round {n} · {p}', { n: a.round, p: half(a.points) })}
          </span>
        ))}
      </span>
    );
  };

  const warn = check && kept !== key && (
    <div className={`kb-callout warn tour-fw${check.f === 'unknown' ? ' soft' : ''}`}>
      <TriangleAlert size={18} aria-hidden />
      <div>
        <b className="tour-wt">
          {check.f === 'no'
            ? Lv('Δεν βγαίνουν ζευγάρια ως τον γύρο {r}', 'The rounds cannot all be paired up to round {r}', { r: R })
            : Lv('Ίσως δεν βγαίνουν ζευγάρια ως τον γύρο {r}', 'The rounds may not all be paired up to round {r}', { r: R })}
        </b>
        <span>
          {check.f === 'no'
            ? L(
                'Μετά τις αποχωρήσεις και τις απουσίες, σε κάποιον γύρο δεν θα υπάρχουν ζευγάρια που δεν έχουν ξαναπαίξει.',
                'After the withdrawals and absences, in some round there will be no pairs left that have not met before.',
              )
            : L('Ο έλεγχος δεν έδωσε σίγουρη απάντηση, γιατί οι συνδυασμοί είναι πολλοί.', 'The check gave no sure answer, because there are too many combinations.')}{' '}
          {check.k !== null &&
            (check.f === 'no'
              ? Lv('Πρόταση: {k} γύροι, γιατί με {k} βγαίνουν όλα τα ζευγάρια.', 'Suggestion: {k} rounds, because with {k} every round can be paired.', { k: check.k })
              : Lv('Με {k} γύρους βγαίνουν σίγουρα όλα τα ζευγάρια.', 'With {k} rounds every round can surely be paired.', { k: check.k }))}
        </span>
        <div className="tour-inrow">
          {check.k !== null && (
            <button type="button" className="kb-btn sm primary" onClick={() => ctx.act({ op: 'setRounds', rounds: check.k })}>
              {Lv('Κάνε τους {k} γύρους', 'Make it {k} rounds', { k: check.k })}
            </button>
          )}
          <button type="button" className="kb-btn sm" onClick={() => setKept(key)}>
            {Lv('Μείνε στους {r}', 'Keep {r}', { r: R })}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="tour-grid-r side">
      <div className="tour-stack">
        {warn}
        <section className="kb-card">
          {/* no scrolling box here: it would cut the "will be away" popover */}
          <table className="tour-t dense">
              <thead>
                <tr>
                  <th className="r">{L('Αρ.', 'No.')}</th>
                  <th>{L('Παίκτης', 'Player')}</th>
                  <th className="r">{L('Βαθμοί', 'Points')}</th>
                  <th>{L('Κατάσταση', 'Status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {players.map((p) => (
                  <tr key={p.id}>
                    <td className="r tour-muted tnum">{p.seedNo}</td>
                    <td>
                      <b>{p.name}</b>
                    </td>
                    <td className="r tnum">{half(points.get(p.id) ?? 0)}</td>
                    <td>{status(p)}</td>
                    <td className="r nowrap">
                      {p.withdrawn === undefined && !ended && (
                        <>
                          <span className="tour-popw">
                            <button
                              type="button"
                              className="kb-btn sm"
                              disabled={awayRounds(s, p).length === 0}
                              title={awayRounds(s, p).length === 0 ? (rr ? L('Όλες οι παρτίδες του έχουν αποτέλεσμα', 'Every game of theirs has a result') : L('Όλοι οι γύροι έχουν ζευγάρια', 'Every round is paired')) : undefined}
                              onClick={() => setAway(away === p.id ? null : p.id)}
                            >
                              {L('Θα λείπει…', 'Will be away…')}
                            </button>
                            {away === p.id && <AwayPop ctx={ctx} player={p} onClose={() => setAway(null)} />}
                          </span>
                          <button type="button" className="kb-btn sm ghost" onClick={() => ctx.act({ op: 'withdraw', player: p.id })}>
                            {L('Αποχωρεί', 'Withdraws')}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
          </table>
        </section>
      </div>
      <div className="tour-stack">
        <AddPlayer ctx={ctx} />
        <div className="kb-callout tour-info">
          <Info size={16} aria-hidden />
          <span>
            {rr
              ? L(
                  'Εδώ δεν υπάρχει ½ για απουσία: η παρτίδα του γύρου χάνεται χωρίς να παιχτεί (forfeit) και ο αντίπαλος παίρνει τον βαθμό. Το «Αποχωρεί» κάνει το ίδιο για όλες τις παρτίδες που μένουν.',
                  "There is no ½ for an absence here: the round's game is lost without being played (forfeit) and the opponent gets the point. “Withdraws” does the same for every game left.",
                )
              : L(
                  "Η εφαρμογή δεν βάζει ποτέ δύο παίκτες να ξαναπαίξουν μεταξύ τους. Γι' αυτό, μετά από αποχωρήσεις και απουσίες, ελέγχει αν βγαίνουν ακόμα ζευγάρια ως τον τελευταίο γύρο.",
                  'The app never pairs two players who have already played each other. So after withdrawals and absences it checks that every round up to the last can still be paired.',
                )}
          </span>
        </div>
      </div>
    </div>
  );
}
