/** Τεστ: οι θέσεις χωρίς λύση παίζονται με τη μηχανή (στόχος, κρίση κινήσεων, υπόδειξη, θέματα του STS). */
import { afterEach, describe, expect, it } from 'vitest';
import { LT, loadLanguage, setLanguage } from '../../src/web/i18n.ts';
import { MATE_CP, evalLabel, gameStatus, practicePrompt, hintFromUci, keepsGoal, practiceGoal, solverEval, stsTheme } from '../../src/web/tactics/practice.ts';
import type { Puzzle } from '../../src/web/tactics/api.ts';
import { lessonGoal } from '../../src/web/tactics/lesson.ts';

const puzzle = (goal: Puzzle['goal']) => ({ goal }) as Puzzle;
afterEach(() => setLanguage('en'));

describe('εξάσκηση με τη μηχανή', () => {
  it('αξιολόγηση από τη σκοπιά του λύτη (η μηχανή μετρά από τα λευκά)', () => {
    expect(solverEval({ cp: 120, mate: null }, true)).toBe(120);
    expect(solverEval({ cp: 120, mate: null }, false)).toBe(-120);
    expect(solverEval({ cp: null, mate: 3 }, true)).toBe(MATE_CP - 30);
    expect(solverEval({ cp: null, mate: -2 }, true)).toBe(-(MATE_CP - 20));
    expect(solverEval(undefined, true)).toBeNull();
  });

  it('localizes practice evaluations and preserves Greek feedback', async () => {
    await loadLanguage('de');
    expect(evalLabel(125)).toBe('+1,3');
    expect(evalLabel(MATE_CP - 30)).toBe('Matt in 3');
    expect(evalLabel(-(MATE_CP - 20))).toBe('Matt gegen dich in 2');
    expect(LT('Καλά: η θέση μένει κερδισμένη ({evaluation}).', 'Good: the position stays winning ({evaluation}).', { evaluation: evalLabel(125) })).toBe('Gut: Die Stellung bleibt gewonnen (+1,3).');
    await loadLanguage('el');
    expect(evalLabel(MATE_CP - 30)).toBe('ματ σε 3');
    expect(LT('Καλά: η θέση μένει κερδισμένη ({evaluation}).', 'Good: the position stays winning ({evaluation}).', { evaluation: evalLabel(125) })).toBe('Καλά: η θέση μένει κερδισμένη (+1,3).');
    await loadLanguage('en');
    expect(evalLabel(125)).toBe('+1.3');
  });

  it('localizes practice and lesson instructions while preserving both built-in languages', async () => {
    await loadLanguage('de');
    expect(practicePrompt('white', 'win', 125, 1, 5)).toBe('Die Quelle enthält keine Lösung für diese Stellung. Du spielst sie gegen die Engine. Weiß ist am Zug. Ziel: die Stellung gewinnen (Bewertung +1,3). Zug 2 von 5.');
    expect(lessonGoal('white', 'win')).toBe('Ziel: Weiß gewinnt.');
    expect(lessonGoal('black', 'draw')).toBe('Ziel: Schwarz hält remis.');
    await loadLanguage('el');
    expect(practicePrompt('white', 'win', 125, 1, 5)).toBe('Η πηγή δεν δίνει λύση για αυτή τη θέση, οπότε την παίζεις με τη μηχανή. Παίζουν λευκά. Στόχος: κέρδισε τη θέση (εκτίμηση +1,3). Κίνηση 2 από 5.');
    expect(lessonGoal('black', 'draw')).toBe('Στόχος: ισοπαλία με τα μαύρα.');
    await loadLanguage('en');
    expect(practicePrompt('black', 'draw', 0, 0, 3)).toBe('The source gives no solution for this position, so you play it against the engine. Black to move. Goal: hold the draw (assessment 0.0). Move 1 of 3.');
    expect(lessonGoal('white', 'win')).toBe('Goal: White wins.');
  });

  it('στόχος: από τα δεδομένα, αλλιώς από την εκτίμηση της μηχανής', () => {
    expect(practiceGoal(puzzle({ kind: 'play', result: 'draw' }), 400)).toBe('draw');
    expect(practiceGoal(puzzle({ kind: 'play' }), 250)).toBe('win');
    expect(practiceGoal(puzzle(null), 40)).toBe('draw');
    expect(practiceGoal(puzzle(null), -260)).toBe('defend');
  });

  it('κρίση: η νίκη πρέπει να μένει νίκη, η ισοπαλία να μη γίνει ήττα', () => {
    expect(keepsGoal('win', 350, 300)).toBe(true);
    expect(keepsGoal('win', 350, 40)).toBe(false);
    expect(keepsGoal('win', 120, 90)).toBe(true);
    // μεγάλο πλεονέκτημα: δεν επιτρέπεται να χαθεί κομμάτι (+10,1 → +1,8)
    expect(keepsGoal('win', 1010, 183)).toBe(false);
    expect(keepsGoal('win', 1010, 942)).toBe(true);
    expect(keepsGoal('win', MATE_CP - 30, 200)).toBe(false);
    expect(keepsGoal('win', MATE_CP - 30, MATE_CP - 50)).toBe(true);
    expect(keepsGoal('draw', 0, -50)).toBe(true);
    expect(keepsGoal('draw', 0, -200)).toBe(false);
    expect(keepsGoal('win', 300, null)).toBe(true);
    // άμυνα σε χειρότερη θέση: κρίνεται σε σχέση με την αρχή
    expect(keepsGoal('defend', -260, -300)).toBe(true);
    expect(keepsGoal('defend', -260, -500)).toBe(false);
    expect(keepsGoal('draw', -70, -100)).toBe(true);
  });

  it('τέλος παρτίδας και υπόδειξη από την κίνηση της μηχανής', () => {
    expect(gameStatus('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1')).toBe('checkmate');
    expect(gameStatus('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).toBe('stalemate');
    expect(gameStatus('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1')).toBe('ongoing');
    const h = hintFromUci('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1', 'e1d2', 2)!;
    expect(h.piece.letter).toBe('K');
    expect(h.from).toBe('e1');
    expect(h.to).toBe('d2');
    expect(h.san).toBeUndefined();
    expect(hintFromUci('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1', 'e2e4', 3)!.san).toBe('e4');
  });

  it('θέματα του STS με πλάνο', () => {
    expect(stsTheme('Undermine')!.plan.length).toBeGreaterThan(20);
    expect(stsTheme('7th Rank')!.name).toBeTruthy();
    expect(stsTheme(undefined)).toBeNull();
  });
});
