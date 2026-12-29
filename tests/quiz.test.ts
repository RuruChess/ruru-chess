/** Tests: the questions of a shared analysis (Wise Owl), as the relay handles them. */
import { describe, expect, it } from 'vitest';
import { answerQuiz, askQuiz, cleanQuestion, quizView, showQuiz, standings, type Quiz, type QuizQuestion } from '../src/core/quiz.ts';

const FEN = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
const choice: QuizQuestion = { fen: FEN, text: '', options: ['Qxf7#', 'd3', 'Nf3', 'Nc3'], right: ['0'], seconds: 20 };
const find: QuizQuestion = { fen: FEN, text: 'Find the best move', options: [], right: ['c4f7'], seconds: 0 };
const players = ['g1', 'g2', 'g3'];
const T = 1_000_000;

const answer = (z: Quiz, pid: string, a: string, at: number) => {
  const next = answerQuiz(z, pid, a, players, at);
  if (!next) throw new Error(`${pid}: η απάντηση δεν μέτρησε`);
  return next;
};

describe('Σοφή κουκουβάγια', () => {
  it('δέχεται μόνο σωστά φτιαγμένες ερωτήσεις', () => {
    expect(cleanQuestion(choice)).toEqual(choice);
    expect(cleanQuestion(find)).toEqual(find);
    expect(cleanQuestion({ ...choice, text: `  ${'a '.repeat(200)}` })!.text).toHaveLength(160);
    const bad: unknown[] = [
      null,
      'x',
      { ...choice, fen: 'nonsense' },
      { ...choice, options: ['Qxf7#'] },
      { ...choice, options: ['a', 'b', 'c', 'd', 'e'] },
      { ...choice, options: ['a', ' '] },
      { ...choice, right: [] },
      { ...choice, right: ['4'] },
      { ...choice, right: ['h5f7'] },
      { ...choice, right: [0] },
      { ...choice, seconds: -1 },
      { ...choice, seconds: 9999 },
      { ...choice, seconds: 'x' },
      { ...find, right: ['e1e8'] },
      { ...find, right: ['0'] },
    ];
    for (const q of bad) expect(cleanQuestion(q), JSON.stringify(q)).toBeNull();
  });

  it('κανείς εκτός από τον οικοδεσπότη δεν βλέπει τη σωστή απάντηση ή τι έπαιξαν οι άλλοι πριν τη δείξει', () => {
    let z = askQuiz(null, choice, T);
    z = answer(z, 'g1', '1', T + 2000);
    for (const pid of ['h', 'g1', 'g2']) {
      const v = quizView(z, pid, 'h', T + 3000);
      expect(v).toMatchObject({ n: 1, phase: 'open', left: 17_000, answered: ['g1'], options: choice.options });
      expect([v.right, v.counts, v.won, v.who]).toEqual(pid === 'h' ? [['0'], undefined, undefined, { g1: { a: '1', ms: 2000 } }] : [undefined, undefined, undefined, undefined]);
      if (pid !== 'h') expect(Object.keys(v)).not.toContain('right');
      expect(v.mine).toBe(pid === 'g1' ? '1' : undefined);
    }
    z = showQuiz(z);
    expect(quizView(z, 'g2', 'h', T + 9000)).toMatchObject({ phase: 'shown', right: ['0'], counts: { 1: 1 }, left: 0 });
    // what each one answered goes only to the host
    expect(quizView(z, 'g2', 'h', T + 9000).who).toBeUndefined();
    expect(quizView(z, 'h', 'h', T + 9000).who).toEqual({ g1: { a: '1', ms: 2000 } });
  });

  it('η πρώτη απάντηση είναι τελική, ο χρόνος κλείνει την ερώτηση και κλείνει νωρίτερα όταν απαντήσουν όλοι', () => {
    let z = askQuiz(null, choice, T);
    expect(answerQuiz(z, 'g1', '9', players, T)).toBeNull();
    expect(answerQuiz(z, 'g1', 0, players, T)).toBeNull();
    z = answer(z, 'g1', '0', T + 1000);
    expect(answerQuiz(z, 'g1', '1', players, T + 1500)).toBeNull();
    // an answer that was on its way when the time ended
    expect(answerQuiz(z, 'g2', '1', players, T + 20_200)).not.toBeNull();
    expect(answerQuiz(z, 'g2', '1', players, T + 21_000)).toBeNull();
    expect(quizView(z, 'g2', 'h', T + 20_500)).toMatchObject({ phase: 'closed', left: 0 });
    z = answer(answer(z, 'g2', '1', T + 2000), 'g3', '0', T + 3000);
    expect(z.phase).toBe('closed');
  });

  it('φτερά: περισσότερα όσο πιο γρήγορα, μόνο για σωστή απάντηση, και αθροίζονται', () => {
    let z = askQuiz(null, choice, T);
    z = answer(answer(answer(z, 'g1', '0', T), 'g2', '0', T + 20_000), 'g3', '2', T + 100);
    z = showQuiz(z);
    expect(z.scores).toEqual({ g1: 10, g2: 5, g3: 0 });
    // shown twice: counted once
    expect(showQuiz(z).scores).toEqual(z.scores);
    z = askQuiz(z, find, T + 60_000);
    expect(z).toMatchObject({ n: 2, phase: 'open', scores: { g1: 10, g2: 5, g3: 0 } });
    // the right move, checkmate (always right) and another legal move
    z = showQuiz(answer(answer(answer(z, 'g1', 'b1c3', T + 61_000), 'g2', 'c4f7', T + 99_000), 'g3', 'h5f7', T + 999_000));
    expect(quizView(z, 'g2', 'h', T).won).toEqual({ g1: 0, g2: 10, g3: 10 });
    expect(z.scores).toEqual({ g1: 10, g2: 15, g3: 10 });
    expect(standings(z.scores, [...players, 'g4'])).toEqual([
      { pid: 'g2', score: 15, place: 1 },
      { pid: 'g1', score: 10, place: 2 },
      { pid: 'g3', score: 10, place: 2 },
      { pid: 'g4', score: 0, place: 4 },
    ]);
    // after the final standings, a new quiz
    expect(askQuiz({ ...z, phase: 'over' }, choice, T)).toMatchObject({ n: 1, scores: {} });
  });

  it('ερώτηση που αντικαταστάθηκε πριν δειχτεί η απάντηση δεν δίνει φτερά', () => {
    const z = answer(askQuiz(null, choice, T), 'g1', '0', T);
    expect(askQuiz(z, find, T + 5).scores).toEqual({});
  });
});
