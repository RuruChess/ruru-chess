import { describe, expect, it } from 'vitest';
import { applyRule, type ShareRules } from '../src/core/share.ts';

describe('Shared analysis notation visibility', () => {
  it('only changes visibility and keeps the flag when a guest is removed', () => {
    const base: ShareRules = { editors: ['g1'], silenced: [], cams: ['g1'] };
    const hidden = applyRule(base, { t: 'hideMoves', on: true }, []);
    expect(hidden).toEqual({ ...base, hideMoves: true });
    const kicked = applyRule(hidden, { t: 'kick', pid: 'g1' }, ['g1']);
    expect(kicked.hideMoves).toBe(true);
    expect(applyRule(kicked, { t: 'hideMoves', on: false }, []).hideMoves).toBe(false);
  });
});
