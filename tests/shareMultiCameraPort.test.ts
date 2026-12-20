import { describe, expect, it } from 'vitest';
import { cleanVoice, isWatching, pickCameras, type VoiceState } from '../src/core/share.ts';
const v = (cam = true): VoiceState => ({ sid: 'abcdef', mic: false, deaf: false, cam });

describe('Shared analysis multi-camera', () => {
  it('orders host, permitted guests and self, with pinned camera first', () => {
    const voices = { h: v(), g1: v(), g2: v(), g3: v() };
    const rules = { editors: [], silenced: [], cams: ['g1', 'g2'] };
    const options = { me: 'g1', pinned: null, voices, rules, order: ['h', 'g1', 'g2', 'g3'] };
    expect(pickCameras(options)).toEqual(['h', 'g2', 'g1']);
    expect(pickCameras({ ...options, pinned: 'g2' })).toEqual(['g2', 'h', 'g1']);
    expect(pickCameras({ ...options, pinned: 'g3' })).toEqual(['h', 'g2', 'g1']);
  });
  it('sanitizes camera requests and supports old single-camera peers', () => {
    const state = cleanVoice({ sid: 'abcdef', cam: true, watch: 'g1', watches: ['g1', 'g2', 'g1', '<script>'] })!;
    expect(state.watches).toEqual(['g1', 'g2']);
    expect(isWatching(state, 'g2')).toBe(true);
    expect(isWatching({ ...v(), watch: 'g2' }, 'g2')).toBe(true);
    expect(isWatching({ ...v(), watch: 'g2', watches: ['g1'] }, 'g2')).toBe(false);
  });
});
