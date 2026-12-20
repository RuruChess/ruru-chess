import { afterEach, describe, expect, it } from 'vitest';
import { coachSegments } from '../src/core/coach.ts';
import { Position, START_FEN } from '../src/core/chess.ts';
import { reviewGame, type GameEval } from '../src/core/review.ts';
import { loadLanguage, setLanguage } from '../src/web/i18n.ts';
import { reviewCoach, reviewReason } from '../src/web/reviewReason.ts';

afterEach(() => setLanguage('en'));

function scholarReview() {
  const moves = ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'];
  const pos = Position.fromFen(START_FEN);
  const evals: GameEval[] = [];
  for (let i = 0; i <= moves.length; i++) {
    evals.push({ ply: i, fen: pos.fen(), cp: i === 6 ? null : 0, mate: i === 6 ? 1 : null, depth: 20, best: [], bestUci: i === 5 ? ['g7g6'] : i === 6 ? ['h5f7'] : moves[i] ? [moves[i]] : [], src: i === 7 ? 'mate' : undefined });
    if (moves[i]) pos.makeMove(pos.parseUci(moves[i]));
  }
  return reviewGame({ startFen: START_FEN, moves, evals });
}

describe('review explanation language', () => {
  it('translates real generated mate reasons and retains both original languages', async () => {
    const reason = scholarReview().moves[5].reason!;
    await loadLanguage('de'); expect(reviewReason(reason)).toBe('Erlaubt Matt in 1');
    await loadLanguage('el'); expect(reviewReason(reason)).toBe('Επιτρέπει ματ σε 1');
    await loadLanguage('en'); expect(reviewReason(reason)).toBe('Allows mate in 1');
  });
  it('translates old saved material, mate, sacrifice and position-change explanations', async () => {
    await loadLanguage('de');
    const cases: Array<[string, string]> = [
      ['The only winning move', 'Der einzige Gewinnzug'],
      ['Loses the knight', 'Verliert den Springer'],
      ['Loses material (−3)', 'Verliert Material (−3)'],
      ['Misses mate in 4', 'Übersieht Matt in 4'],
      ['A sacrifice (−2) that holds', 'Ein Opfer (−2), das die Stellung hält'],
      ['Missed win: loses the queen', 'Verpasster Gewinn: verliert die Dame'],
      ['Missed win: from winning to equal', 'Verpasster Gewinn: von gewonnen zu ausgeglichen'],
      ['Missed win: the position stays equal', 'Verpasster Gewinn: die Stellung bleibt ausgeglichen'],
      ['Loses ground (the position stays slightly better)', 'Verliert an Boden (die Stellung bleibt etwas besser)'],
      ['The position goes from clearly better to lost', 'Die Stellung ist jetzt verloren (zuvor klar besser)'],
    ];
    for (const [en, expected] of cases) expect(reviewReason({ en, el: 'ελληνικά' })).toBe(expected);
  });
  it('recognizes every engine evaluation band in stored position changes', async () => {
    await loadLanguage('de');
    const bands = ['winning', 'clearly better', 'slightly better', 'equal', 'slightly worse', 'clearly worse', 'lost'];
    for (const before of bands) for (const after of bands) {
      if (before === after) continue;
      const english = `The position goes from ${before} to ${after}`;
      expect(reviewReason({ el: 'θέση', en: english })).not.toBe(english);
    }
  });
  it('translates supported coach comments while preserving clickable move markers', async () => {
    await loadLanguage('de');
    const text = { el: 'Υπήρχε ματ: ⟨Qxf7#⟩!', en: 'There was mate: ⟨Qxf7#⟩!' };
    expect(reviewCoach(text)).toBe('Es gab Matt: ⟨Qxf7#⟩!');
    expect(coachSegments(reviewCoach(text))).toEqual([{ text: 'Es gab Matt: ' }, { san: 'Qxf7#' }, { text: '!' }]);
    expect(reviewCoach({ el: 'x', en: 'Allows mate in 2: the back rank is weak.' })).toBe('Erlaubt Matt in 2: Die Grundreihe ist schwach.');
    const extended = 'Allows mate in 2. Another sentence.';
    expect(reviewCoach({ el: 'x', en: extended })).toBe(extended);
    await loadLanguage('el'); expect(reviewCoach(text)).toBe(text.el);
  });
  it('leaves unrecognized or other-language reasons untouched', async () => {
    const unknown = { en: 'Unrecognized reason: knight on f3', el: 'Άγνωστη αιτία' };
    await loadLanguage('de'); expect(reviewReason(unknown)).toBe(unknown.en);
    expect(reviewReason({ en: 'The position goes from unknown to equal', el: 'άγνωστο' })).toBe('The position goes from unknown to equal');
    await loadLanguage('fr'); expect(reviewReason({ en: 'Allows mate in 2', el: 'Επιτρέπει ματ σε 2' })).toBe('Allows mate in 2');
  });
});
