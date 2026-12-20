import { afterEach, expect, it } from 'vitest';
import { loadLanguage, setLanguage } from '../../src/web/i18n.ts';
import { turnPrompt, variationCompletion, variationPrompt, variationTitle } from '../../src/web/tactics/solutionText.ts';

afterEach(() => setLanguage('en'));
it('translates variation and move prompts while preserving moves and built-in languages', async () => {
  await loadLanguage('de');
  expect(variationTitle(2, 3)).toBe('Nebenvariante 2 von 3 der Lösung');
  expect(variationCompletion(1)).toBe('Einschließlich der Nebenvariante der Lösung.');
  expect(variationCompletion(3)).toBe('Einschließlich der 3 Nebenvarianten der Lösung.');
  expect(variationPrompt('black', 'Nf6+', true)).toBe('Richtig! Zurück zur Lösung: Was geschieht, wenn Schwarz Nf6+ spielt?');
  expect(variationPrompt('white', 'e4', false)).toBe('Weiß spielte e4 statt der Hauptvariante. Finde die Fortsetzung.');
  expect(turnPrompt('black', 'white', false, 'Nf6+')).toBe('Schwarz hat gerade Nf6+ gespielt.');
  expect(turnPrompt('black', 'white', true, null)).toBe('Schwarz zieht…');
  expect(turnPrompt('black', 'white', false, null)).toBe('Weiß ist am Zug.');
  await loadLanguage('el');
  expect(variationPrompt('black', 'Nf6+', true)).toBe('Σωστά! Πίσω στη λύση: τι γίνεται αν τα μαύρα παίξουν Nf6+;');
  expect(variationCompletion(1)).toBe('Μαζί με την υποβαριάντα της λύσης.');
  expect(variationCompletion(3)).toBe('Μαζί με τις 3 υποβαριάντες της λύσης.');
  expect(turnPrompt('black', 'white', false, 'Nf6+')).toBe('Τα μαύρα μόλις έπαιξαν Nf6+.');
  expect(turnPrompt('black', 'white', false, null)).toBe('Παίζουν λευκά.');
  await loadLanguage('en');
  expect(variationPrompt('black', 'Nf6+', true)).toBe('Correct! Back to the solution: what if Black plays Nf6+?');
  expect(turnPrompt('black', 'white', false, null)).toBe('White to move.');
  expect(variationCompletion(1)).toBe('Together with the sub-variation of the solution.');
  expect(variationCompletion(3)).toBe('Together with the 3 sub-variations of the solution.');
});
