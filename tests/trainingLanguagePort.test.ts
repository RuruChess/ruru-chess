import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/web/store.ts', () => ({ useApp: () => ({}), reportError: () => {} }));
import { loadLanguage, setLanguage } from '../src/web/i18n.ts';
import { CollectionSide } from '../src/web/tactics/Collection.tsx';
import { evalText, themeLabel } from '../src/web/tactics/common.tsx';

afterEach(() => setLanguage('en'));

describe('training translations', () => {
  it('uses the chess meaning of a theme and falls back without leaking translation keys', async () => {
    const pin = { key: 'pin', el: 'Κάρφωμα', en: 'Pin' };
    await loadLanguage('de');
    expect(themeLabel(pin)).toBe('Fesselung');
    expect(themeLabel({ key: 'unknown', el: 'Άγνωστο', en: 'Unknown theme' })).toBe('Unknown theme');
    await loadLanguage('fr');
    expect(themeLabel(pin)).toBe('Pin');
    await loadLanguage('el');
    expect(themeLabel(pin)).toBe('Κάρφωμα');
  });

  it('formats engine scores and mate descriptions in the selected language', async () => {
    await loadLanguage('de');
    expect(evalText(125, null)).toBe('+1,3');
    expect(evalText(-125, null)).toBe('−1,3');
    expect(evalText(0, null)).toBe('0,0');
    expect(evalText(null, -3)).toBe('Matt in 3 für den Gegner');
    await loadLanguage('en');
    expect(evalText(125, null)).toBe('+1.3');
    expect(evalText(0, null)).toBe('0.0');
    await loadLanguage('el');
    expect(evalText(null, 2)).toBe('ματ σε 2 για σένα');
  });

  it('renders the collection position using formatted dynamic values', async () => {
    await loadLanguage('de');
    const html = renderToStaticMarkup(createElement(CollectionSide, { name: 'Test', file: '', index: 999, total: 1250, solution: 'lines', onList() {} }));
    expect(html).toContain('Stellung 1.000 von 1.250');
    await loadLanguage('el');
    const greek = renderToStaticMarkup(createElement(CollectionSide, { name: 'Test', file: '', index: 1, total: 10, solution: 'lines', onList() {} }));
    expect(greek).toContain('Θέση 2 από 10');
  });
});
