import { afterEach, expect, it } from 'vitest';
import { loadLanguage, setLanguage } from '../../src/web/i18n.ts';
import type { Hint } from '../../src/web/tactics/api.ts';
import { hintDestinationText, hintPieceText } from '../../src/web/tactics/hintText.ts';

afterEach(() => setLanguage('en'));
it('translates all six piece hints and retains Greek and English', async () => {
  const names = [
    ['P', 'Πιόνι', 'Pawn', 'Der Bauer'], ['N', 'Ίππος', 'Knight', 'Der Springer'],
    ['B', 'Αξιωματικός', 'Bishop', 'Der Läufer'], ['R', 'Πύργος', 'Rook', 'Der Turm'],
    ['Q', 'Βασίλισσα', 'Queen', 'Die Dame'], ['K', 'Βασιλιάς', 'King', 'Der König'],
  ];
  await loadLanguage('de');
  for (const [letter, el, en, expected] of names) {
    const h = { piece: { letter, el, en }, from: 'a2' } as Hint;
    expect(hintPieceText(h)).toBe(`${expected} auf a2`);
  }
  expect(hintDestinationText('a3')).toBe('Zieht nach a3');
  const pawn = { piece: { letter: 'P', el: 'Πιόνι', en: 'Pawn' }, from: 'a2' } as Hint;
  await loadLanguage('el');
  expect(hintPieceText(pawn)).toBe('Το πιόνι στο a2');
  expect(hintDestinationText('a3')).toBe('Πηγαίνει στο a3');
  await loadLanguage('en');
  expect(hintPieceText(pawn)).toBe('The pawn on a2');
  expect(hintDestinationText('a3')).toBe('It goes to a3');
});
