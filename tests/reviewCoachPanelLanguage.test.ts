import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/web/store.ts', () => ({ useApp: (select: (s: unknown) => unknown) => select({ settings: null }), reportError: () => {} }));
vi.mock('../src/web/eco.ts', () => ({ useEcoBook: () => null }));

import { coachMove } from '../src/core/coach.ts';
import { GameController } from '../src/web/gameModel.ts';
import { loadLanguage, setLanguage } from '../src/web/i18n.ts';
import { ReviewPanel } from '../src/web/components/ReviewPanel.tsx';

afterEach(() => setLanguage('en'));

describe('review panel coach translation', () => {
  it('renders translated compound comments and SAN in the actual panel', async () => {
    const result = coachMove({ fen: '6k1/5ppp/8/n7/8/8/8/R5K1 b - - 0 1', uci: 'a5c4', cls: 'blunder', best: ['h7h6'], reply: ['a1a8'], before: { cp: 0, mate: null }, after: { cp: null, mate: 1 }, phase: 'middlegame', ply: 1 });
    const { ctrl } = GameController.fromPgn('1. e4 *');
    ctrl.goTo(ctrl.game.mainline()[0]);
    const move = { ply: 1, white: true, label: '1. e4', san: 'e4', uci: 'e2e4', cls: 'blunder', nag: 4, phase: 'middlegame', wcLoss: 0, cpLoss: 0, accuracy: 0, best: null, before: { cp: 0, mate: null }, after: { cp: null, mate: 1 }, reason: null, coach: result, reply: null };
    const review = { moves: [move], keyMoments: [], white: { analysed: false }, black: { analysed: false }, sides: 'both', bookPlies: 0, opening: null, summary: { en: '', el: '' } };
    const props = { ctrl, fa: { job: null, live: null, result: null, error: null, start: async () => {}, cancel: () => {} }, valid: { key: '', review, evals: [] }, names: { white: '', black: '' }, style: 'san', graphOn: false, onToggleGraph() {}, onRuru() {}, practice: { count: 0, mine: false }, onPractice() {}, badgesOn: false, onToggleBadges() {}, arrowsOn: false, onToggleArrows() {}, quiet: false, view: 'coach', onView() {}, onHoldView() {} };
    await loadLanguage('de');
    const html = renderToStaticMarkup(createElement(ReviewPanel, props as never));
    expect(html).toContain('Erlaubt Matt in 1: Die Grundreihe ist schwach.');
    expect(html).toContain('class="rv-san">h6</b>');
    expect(html).toContain('war besser.');
    await loadLanguage('el');
    expect(renderToStaticMarkup(createElement(ReviewPanel, props as never))).toContain('Επιτρέπει ματ σε 1');
  });
});
