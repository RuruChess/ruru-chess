/** Tests: spoken move phrasing (EN/EL) and PhraseListener push-to-talk + auto-mute. */
import { describe, expect, it, vi } from 'vitest';
import { PhraseListener } from '../../src/core/assistant/phraseListener.ts';
import { CALIBRATION_STEPS, sanToSpeech } from '../../src/core/assistant/speechMove.ts';
import { Position } from '../../src/core/chess.ts';

describe('sanToSpeech', () => {
  it('speaks standard moves, captures, castling, disambiguation and promotions in English', () => {
    expect(sanToSpeech('Nf3', 'en')).toBe('Knight f 3');
    expect(sanToSpeech('e4', 'en')).toBe('e 4');
    expect(sanToSpeech('Bxc6+', 'en')).toBe('Bishop takes c 6, check');
    expect(sanToSpeech('exd5', 'en')).toBe('e takes d 5');
    expect(sanToSpeech('Rae1', 'en')).toBe('Rook a to e 1');
    expect(sanToSpeech('O-O', 'en')).toBe('castles kingside');
    expect(sanToSpeech('O-O-O+', 'en')).toBe('castles queenside, check');
    expect(sanToSpeech('e8=Q#', 'en')).toBe('e 8 promotes to Queen, checkmate');
  });

  it('speaks moves clearly in Greek', () => {
    expect(sanToSpeech('Nf3', 'el')).toBe('Ίππος ζ 3');
    expect(sanToSpeech('Bxc6+', 'el')).toBe('Αξιωματικός παίρνει γ 6, σαχ');
    expect(sanToSpeech('O-O', 'el')).toBe('Μικρό ροκέ');
    expect(sanToSpeech('O-O-O#', 'el')).toBe('Μεγάλο ροκέ, ματ');
    expect(sanToSpeech('e8=Q', 'el')).toBe('ε 8 προαγωγή σε Βασίλισσα');
  });

  it('calibration steps are 8 legal moves covering files a to h', () => {
    expect(CALIBRATION_STEPS).toHaveLength(8);
    expect(CALIBRATION_STEPS.map((s) => s.file)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    for (const step of CALIBRATION_STEPS) {
      const pos = Position.fromFen(step.fen);
      expect(pos.parseUci(step.uci)).not.toBe(0);
    }
  });
});

describe('PhraseListener push-to-talk and mute', () => {
  const tone = (len: number, amp = 0.2) => Float32Array.from({ length: len }, (_, i) => Math.sin(i * 0.1) * amp);

  it('ignores all audio while muted for spoken opponent moves', async () => {
    const recognize = vi.fn(async () => 'ok');
    const done = vi.fn();
    const pl = new PhraseListener<string>(16_000, { recognize, unfinished: () => false, done, failed: () => {} });
    pl.setMuted(true);
    for (let i = 0; i < 40; i++) pl.push(tone(1024));
    for (let i = 0; i < 40; i++) pl.push(new Float32Array(1024));
    expect(recognize).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
    expect(pl.level).toBe(0);
    pl.setMuted(false, 350);
    // immediate noise inside tail is ignored
    pl.push(tone(1600));
    expect(recognize).not.toHaveBeenCalled();
  });

  it('in push-to-talk mode ignores room sound and recognises immediately on release', async () => {
    const recognize = vi.fn(async (sound: Float32Array) => `len:${sound.length}`);
    const done = vi.fn();
    const pl = new PhraseListener<string>(16_000, { recognize, unfinished: () => false, done, failed: () => {} });
    pl.setPushToTalk(true);

    // ambient sound while not holding does not trigger recognition
    for (let i = 0; i < 20; i++) pl.push(tone(1024));
    expect(recognize).not.toHaveBeenCalled();

    // hold -> push blocks -> release -> immediate recognize + done
    pl.startPush();
    pl.push(tone(1024));
    pl.push(tone(1024));
    pl.push(tone(1024));
    expect(recognize).not.toHaveBeenCalled();
    pl.stopPush();
    expect(recognize).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(done).toHaveBeenCalledWith('len:3072');

    // muting cancels an active push cleanly
    pl.startPush();
    pl.push(tone(2048));
    pl.setMuted(true);
    pl.stopPush();
    expect(recognize).toHaveBeenCalledTimes(1);
  });
});
