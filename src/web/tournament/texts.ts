/** Texts of the private tournaments that more than one page uses: names of the formats, progress, dates, errors. */
import { intlLocale } from '../../core/lang.ts';
import type { Clock, ListProgress } from '../../core/tournament/doc.ts';
import type { Format } from '../../core/tournament/types.ts';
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

/** Round n of m; in a knockout the last three rounds by name. */
export function roundText(format: Format, n: number, of: number): string {
  if (format === 'ko') {
    if (n === of) return L('Τελικός', 'Final');
    if (n === of - 1) return L('Ημιτελικά', 'Semi-finals');
    if (n === of - 2) return L('Προημιτελικά', 'Quarter-finals');
  }
  return Lv('Γύρος {n} από {m}', 'Round {n} of {m}', { n, m: of });
}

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

/** Text for an error of the tournament routes (codes from src/server/tournaments.ts). */
export function errorText(e: unknown): string {
  const code = e instanceof ApiError ? e.message : '';
  switch (code) {
    case 'REV':
      return L('Άλλαξε σε άλλο παράθυρο. Δες τις αλλαγές και ξαναδοκίμασε.', 'It changed in another window. Check the changes and try again.');
    case 'BROKEN':
      return L('Το αρχείο δεν διαβάζεται.', 'The file cannot be read.');
    case 'NOT_FOUND':
      return L('Δεν υπάρχει πια. Ίσως σβήστηκε σε άλλο παράθυρο.', 'It is no longer there. It may have been deleted in another window.');
    default:
      return L('Δεν αποθηκεύτηκε. Ξαναδοκίμασε.', 'It was not saved. Try again.');
  }
}
