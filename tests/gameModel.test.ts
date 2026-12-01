import { describe, expect, it } from 'vitest';
import { START_FEN } from '../src/core/chess.ts';
import { GameController } from '../src/web/gameModel.ts';

describe('νέα παρτίδα και «Αποθήκευση;»', () => {
  it('η κενή νέα παρτίδα στην αρχική θέση δεν θέλει αποθήκευση', () => {
    const c = new GameController();
    c.newGame();
    expect(c.dirty).toBe(false);
    c.newGame(START_FEN);
    expect(c.dirty).toBe(false);
  });

  it('θέση από διάγραμμα του PDF, χωρίς κινήσεις: θέλει αποθήκευση', () => {
    const c = new GameController();
    c.newGame('8/1KP5/p7/8/6k1/8/5r2/2R5 b - - 0 1', true);
    expect(c.dirty).toBe(true);
    expect(c.game.root.children).toHaveLength(0);
    expect(c.game.isStandardStart).toBe(false);
    // μετά την αποθήκευση, ή με νέα κενή παρτίδα, πάλι καθαρή
    c.markSaved();
    expect(c.dirty).toBe(false);
    c.newGame('8/1KP5/p7/8/6k1/8/5r2/2R5 b - - 0 1', true);
    c.newGame();
    expect(c.dirty).toBe(false);
  });
});
