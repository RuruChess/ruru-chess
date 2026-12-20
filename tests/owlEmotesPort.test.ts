import { describe, expect, it } from 'vitest';
import { EMOTE_COOLDOWN_MS, EMOTE_RATE_MS, isOwlEmote, OWL_EMOTES } from '../src/core/emotes.ts';

describe('Owl emotes', () => {
  it('accepts only the eight defined identifiers', () => {
    expect(OWL_EMOTES).toHaveLength(8);
    expect(new Set(OWL_EMOTES.map((e) => e.id)).size).toBe(8);
    for (const e of OWL_EMOTES) { expect(isOwlEmote(e.id)).toBe(true); expect(e.el).toBeTruthy(); expect(e.en).toBeTruthy(); }
    for (const bad of ['', 'GG', '<script>', 'unknown', null, 1, {}, '__proto__']) expect(isOwlEmote(bad)).toBe(false);
    expect(EMOTE_COOLDOWN_MS).toBeGreaterThanOrEqual(EMOTE_RATE_MS);
  });
});
