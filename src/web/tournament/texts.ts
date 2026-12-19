/** Texts of the private tournaments that more than one page uses: names of the formats, progress, dates, errors. */
import { intlLocale } from '../../core/lang.ts';
import type { Clock, ListProgress } from '../../core/tournament/doc.ts';
import type { ErrCode, Format, Match, Result, TournamentState } from '../../core/tournament/types.ts';
import { ApiError } from '../api.ts';
import { L, Lv, language } from '../i18n.ts';

export function formatName(f: Format): string {
  switch (f) {
    case 'swiss':
      return L('Ελβετικό', 'Swiss');
    case 'rr':
      return L('Όλοι με όλους', 'Round-robin');
    case 'ko':
      return L('Νοκ άουτ', 'Knockout');
    case 'dko':
      return L('Διπλό νοκ άουτ', 'Double knockout');
  }
}

export const clockText = (c: Clock) => `${c.minutes}+${c.increment}`;

export const playersText = (n: number) => Lv('{n} παίκτες', '{n} players', { n });
export const kidsText = (n: number) => (n === 1 ? L('1 παιδί', '1 child') : Lv('{n} παιδιά', '{n} children', { n }));
export const tournamentsText = (n: number) => (n === 1 ? L('1 τουρνουά', '1 tournament') : Lv('{n} τουρνουά', '{n} tournaments', { n }));

/** A knockout round: the last three by name, the others by number. */
export function koRoundName(n: number, of: number): string {
  if (n === of) return L('Τελικός', 'Final');
  if (n === of - 1) return L('Ημιτελικά', 'Semi-finals');
  if (n === of - 2) return L('Προημιτελικά', 'Quarter-finals');
  return Lv('Γύρος {n}', 'Round {n}', { n });
}

/** Round n of m; in a knockout the last three rounds by name. */
export function roundText(format: Format, n: number, of: number): string {
  if (format === 'ko' && n >= of - 2) return koRoundName(n, of);
  return Lv('Γύρος {n} από {m}', 'Round {n} of {m}', { n, m: of });
}

/** A match with two players (no bye) is drawn in the bracket and numbered in its round. */
export const drawn = (m: Match) => m.a !== 'bye' && m.b !== 'bye';

/**
 * Name of a match. Knockout: "Quarter-final 2", numbered among the drawn matches of its round. Double knockout: the
 * bracket and the place in it ("W2.1" winners, "L3.2" losers), and the finals.
 */
export function matchName(s: TournamentState, m: Match): string {
  if (m.id === 'GF') return L('Τελικός', 'Final');
  if (m.id === 'GF2') return L('Τελικός 2', 'Final 2');
  const [, br, r, j] = /^([WL])(\d+)-(\d+)$/.exec(m.id) ?? ['', 'W', '0', '0'];
  if (s.format === 'dko') return br === 'W' ? Lv('Κ{r}.{j}', 'W{r}.{j}', { r, j }) : Lv('Η{r}.{j}', 'L{r}.{j}', { r, j });
  const n = m.round;
  const K = s.settings.rounds;
  const i = s.matches.filter((x) => x.round === n && drawn(x)).indexOf(m) + 1;
  if (n === K) return L('Τελικός', 'Final');
  if (n === K - 1) return Lv('Ημιτελικός {i}', 'Semi-final {i}', { i });
  if (n === K - 2) return Lv('Προημιτελικός {i}', 'Quarter-final {i}', { i });
  return Lv('Γύρος {n} · αγώνας {i}', 'Round {n} · match {i}', { n, i });
}

/** "1 game + Armageddon", the games of a knockout match. */
export const matchGamesText = (gpm: 1 | 2) => (gpm === 1 ? L('1 παρτίδα + Αρμαγεδδώνας', '1 game + Armageddon') : L('2 παρτίδες + Αρμαγεδδώνας', '2 games + Armageddon'));

/** Clock minutes from seconds: 5′, or 4′30″. */
export const minutesText = (sec: number) => `${Math.floor(sec / 60)}′${sec % 60 ? `${sec % 60}″` : ''}`;

export function progressText(format: Format, p: ListProgress): string {
  if (p.kind === 'round') return roundText(format, p.round, p.of);
  return Lv('Τελείωσε · Πρώτη θέση: {names}', 'Finished · First place: {names}', { names: p.first.join(', ') });
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
export const shortDate = (d: Date) => new Intl.DateTimeFormat(intlLocale(language()), { day: 'numeric', month: 'numeric' }).format(d);

/** "changed today", "changed yesterday", "changed 10/12"; for a finished tournament only the day. */
export function updatedText(iso: string, done: boolean): string {
  const d = new Date(iso);
  if (done) return shortDate(d);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (dayKey(d) === dayKey(today)) return L('άλλαξε σήμερα', 'changed today');
  if (dayKey(d) === dayKey(yesterday)) return L('άλλαξε χθες', 'changed yesterday');
  return Lv('άλλαξε {date}', 'changed {date}', { date: shortDate(d) });
}

/** Points: 1.5 is "1½", 0.5 is "½". */
export function half(x: number): string {
  const w = Math.floor(x + 1e-9);
  const h = x - w > 0.01;
  return (w || !h ? String(w) : '') + (h ? '½' : '');
}

/** "1 point", "½ point", "0 points". */
export const pointsText = (x: number) => (x === 1 ? L('1 βαθμός', '1 point') : x === 0.5 ? L('½ βαθμός', '½ point') : Lv('{p} βαθμοί', '{p} points', { p: half(x) }));

/** Tie-break values with the decimal mark of the language (1,5 in Greek). */
export const dec = (x: number) => new Intl.NumberFormat(intlLocale(language()), { maximumFractionDigits: 2 }).format(x);

const RESULT_LABEL: Record<Result, string> = { '1-0': '1-0', '0-1': '0-1', '1/2': '½-½', '+-': '+/-', '-+': '-/+', '--': '-/-' };
export const resultLabel = (r: Result) => RESULT_LABEL[r];

/** Text for a code the tournament core refused a change with. */
export function refusedText(code: ErrCode, data?: Record<string, unknown>): string {
  const round = typeof data?.round === 'number' ? data.round : 0;
  switch (code) {
    case 'RESULTS_MISSING':
      return Lv('Λείπουν αποτελέσματα στον γύρο {n}.', 'Results are missing in round {n}.', { n: round });
    case 'ROUND_HAS_RESULTS':
      return Lv('Ο γύρος {n} έχει ήδη αποτελέσματα.', 'Round {n} already has results.', { n: round });
    case 'ROUND_PAIRED':
      return Lv('Ο γύρος {n} έχει ήδη ζευγάρια.', 'Round {n} is already paired.', { n: round });
    case 'FINISHED':
      return L('Το τουρνουά έφτασε στον τελευταίο γύρο.', 'The tournament has reached its last round.');
    case 'NO_LEGAL_PAIRING':
      return L('Ο γύρος δεν βγαίνει. Δες τους παίκτες και ξαναδοκίμασε.', 'The round cannot be paired. Check the players and try again.');
    case 'LOCKED':
      return L('Ένας επόμενος αγώνας έχει ήδη αποτέλεσμα και θα άλλαζαν οι παίκτες του. Καθάρισε πρώτα εκείνο το αποτέλεσμα.', 'A later match already has a result and its players would change. Clear that result first.');
    case 'TOO_FEW_PLAYERS':
      return L('Για τον γύρο χρειάζονται τουλάχιστον 2 παίκτες.', 'A round needs at least 2 players.');
    case 'SWISS_TOO_MANY_ROUNDS':
      return Lv('Με αυτούς τους παίκτες βγαίνουν έως {max} γύροι.', 'These players can have up to {max} rounds.', { max: typeof data?.max === 'number' ? data.max : 0 });
    default:
      return L('Δεν αποθηκεύτηκε. Ξαναδοκίμασε.', 'It was not saved. Try again.');
  }
}

/** Text for an error of the tournament routes (codes from src/server/tournaments.ts). */
export function errorText(e: unknown): string {
  const code = e instanceof ApiError ? e.message : '';
  switch (code) {
    case 'REV':
      return L('Άλλαξε σε άλλο παράθυρο. Δες τις αλλαγές και ξαναδοκίμασε.', 'It changed in another window. Check the changes and try again.');
    case 'BROKEN':
      return L('Το αρχείο δεν διαβάζεται.', 'The file cannot be read.');
    case 'DUPLICATE_NAME':
      return L('Υπάρχει ήδη παίκτης με αυτό το όνομα.', 'A player with this name is already there.');
    case 'NOT_FOUND':
      return L('Δεν υπάρχει πια. Ίσως σβήστηκε σε άλλο παράθυρο.', 'It is no longer there. It may have been deleted in another window.');
    default:
      return L('Δεν αποθηκεύτηκε. Ξαναδοκίμασε.', 'It was not saved. Try again.');
  }
}
