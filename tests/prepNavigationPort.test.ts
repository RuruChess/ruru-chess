import { describe, expect, it } from 'vitest';
import { EMPTY_NAV, playNavMove, seekNav, setNavLine, stepNav } from '../src/web/prep/nav.ts';

describe('opponent preparation navigation', () => {
  it('retains the continuation while moving back and forward', () => {
    const line = ['e4', 'e5', 'Nf3'];
    const selected = setNavLine(line);
    line.push('Nc6');
    const back = stepNav(selected, -2);
    expect(back).toEqual({ line: ['e4', 'e5', 'Nf3'], ply: 1 });
    expect(playNavMove(back, 'e5')).toEqual({ line: ['e4', 'e5', 'Nf3'], ply: 2 });
    expect(stepNav(back, 99).ply).toBe(3);
    expect(seekNav(back, -10).ply).toBe(0);
  });

  it('discards the old continuation only when a different move is played', () => {
    const back = seekNav(setNavLine(['e4', 'e5', 'Nf3']), 1);
    expect(playNavMove(back, 'c5')).toEqual({ line: ['e4', 'c5'], ply: 2 });
    expect(playNavMove(EMPTY_NAV, 'd4')).toEqual({ line: ['d4'], ply: 1 });
  });
});
