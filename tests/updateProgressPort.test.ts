import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { loadLanguage, setLanguage } from '../src/web/i18n.ts';
import { UpdateProgress } from '../src/web/components/UpdateProgress.tsx';

afterEach(() => setLanguage('en'));
describe('update progress display', () => {
  it('shows a bounded percentage and byte totals in German', async () => {
    await loadLanguage('de');
    const html = renderToStaticMarkup(createElement(UpdateProgress, { got: 524288, total: 1048576 }));
    expect(html).toContain('Update wird heruntergeladen');
    expect(html).toContain('50% (512 KB / 1.0 MB)');
    expect(html).toContain('aria-valuenow="50"');
    expect(renderToStaticMarkup(createElement(UpdateProgress, { got: 200, total: 100 }))).toContain('aria-valuenow="100"');
  });
  it('shows unknown size as indeterminate and keeps Greek', async () => {
    await loadLanguage('el');
    const html = renderToStaticMarkup(createElement(UpdateProgress, { got: 100, total: 0 }));
    expect(html).toContain('Λήψη ενημέρωσης');
    expect(html).toContain('upd-bar-fill indet');
    expect(html).not.toContain('aria-valuenow');
  });
});
