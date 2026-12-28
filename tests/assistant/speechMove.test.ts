/** Tests: spoken move phrasing (EN/EL), SpeechSynthesis reliability, and PhraseListener push-to-talk + auto-mute. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhraseListener } from '../../src/core/assistant/phraseListener.ts';
import { CALIBRATION_STEPS, askPromptSpeech, sanToSpeech } from '../../src/core/assistant/speechMove.ts';
import { Position } from '../../src/core/chess.ts';
import {
  cancelSpeech,
  pickVoice,
  rankEnglishVoices,
  resetSpeechForTests,
  setPreferredVoice,
  speakAskOptions,
  speakMove,
  speakPrompt,
  tellSpeech,
  unlockSpeech,
} from '../../src/web/speech.ts';

describe('sanToSpeech', () => {
  it('speaks standard moves, captures, castling, disambiguation and promotions in English', () => {
    expect(sanToSpeech('Nf3', 'en')).toBe('Knight f 3');
    expect(sanToSpeech('e4', 'en')).toBe('e 4');
    expect(sanToSpeech('Bxc6+', 'en')).toBe('Bishop takes c 6, check');
    expect(sanToSpeech('exd5', 'en')).toBe('e takes d 5');
    expect(sanToSpeech('Rae1', 'en')).toBe('Rook ay to e 1');
    expect(sanToSpeech('axb5', 'en')).toBe('ay takes b 5'); // (a lonely "a" would be read as the article)
    expect(sanToSpeech('Qa4xc6', 'en')).toBe('Queen ay 4 takes c 6');
    expect(sanToSpeech('O-O', 'en')).toBe('castles kingside');
    expect(sanToSpeech('O-O-O+', 'en')).toBe('castles queenside, check');
    expect(sanToSpeech('e8=Q#', 'en')).toBe('e 8 promotes to Queen, checkmate');
  });

  it('speaks moves clearly in Greek', () => {
    expect(sanToSpeech('Nf3', 'el')).toBe('Ίππος ζήτα 3');
    expect(sanToSpeech('Bxc6+', 'el')).toBe('Αξιωματικός παίρνει γάμα 6, σαχ');
    expect(sanToSpeech('O-O', 'el')).toBe('Μικρό ροκέ');
    expect(sanToSpeech('O-O-O#', 'el')).toBe('Μεγάλο ροκέ, ματ');
    expect(sanToSpeech('e8=Q', 'el')).toBe('έψιλον 8 προαγωγή σε Βασίλισσα');
  });

  it('calibration steps are 8 legal moves covering files a to h', () => {
    expect(CALIBRATION_STEPS).toHaveLength(8);
    expect(CALIBRATION_STEPS.map((s) => s.file)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    for (const step of CALIBRATION_STEPS) {
      const pos = Position.fromFen(step.fen);
      expect(pos.parseUci(step.uci)).not.toBe(0);
    }
  });

  it('askPromptSpeech formats 1 to 3 candidate moves clearly; the words to answer with are English in both languages', () => {
    expect(askPromptSpeech(['d3'], 'en')).toBe('Did you mean d 3? Say yes or no.');
    expect(askPromptSpeech(['d3'], 'el')).toBe('Εννοούσες δέλτα 3; Πες yes ή no.');
    expect(askPromptSpeech(['Bb4', 'Bd4'], 'en')).toBe('Did you mean Bishop b 4 or Bishop d 4? Say one or two.');
    expect(askPromptSpeech(['b4', 'd4', 'g4'], 'en')).toBe('Did you mean b 4, d 4, or g 4? Say one, two, or three.');
    expect(askPromptSpeech(['Bb4', 'Bd4'], 'el')).toBe('Εννοούσες Αξιωματικός βήτα 4 ή Αξιωματικός δέλτα 4; Πες one ή two.');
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

  /** a listener that remembers the sounds it was asked to recognise */
  const listening = () => {
    const sounds: Float32Array[] = [];
    const done = vi.fn();
    const pl = new PhraseListener<number>(16_000, {
      recognize: async (sound) => sounds.push(sound),
      unfinished: () => false,
      done,
      failed: () => {},
    });
    const say = (ms: number, amp = 0.2) => pl.push(tone(ms * 16, amp));
    return { pl, sounds, done, say };
  };
  const ms = (sound: Float32Array) => sound.length / 16;

  it('push-to-talk: hears only what is said while the key is down, and answers without waiting for quiet', async () => {
    const { pl, sounds, done, say } = listening();
    pl.setPushToTalk(true);
    say(1000);
    say(1000, 0);
    expect(sounds).toHaveLength(0);

    pl.startPush();
    say(500);
    pl.stopPush();
    expect(sounds).toHaveLength(0); // the last sound is still in the air
    say(150);
    expect(sounds).toHaveLength(1);
    expect(ms(sounds[0])).toBe(200 + 500 + 150);
    await Promise.resolve();
    expect(done).toHaveBeenCalledTimes(1);
    say(1000);
    expect(sounds).toHaveLength(1);

    // a touch of the key is not a phrase
    pl.startPush();
    say(60);
    pl.stopPush();
    say(1000);
    expect(sounds).toHaveLength(1);
  });

  it('push-to-talk: of a very long talk only the end counts, and quiet is counted from the last press', () => {
    const { pl, sounds, say } = listening();
    pl.setPushToTalk(true);
    pl.startPush();
    say(20_000, 0.1);
    say(1000, 0.3);
    expect(pl.silentMs).toBe(0);
    pl.stopPush();
    say(150, 0.3);
    expect(ms(sounds[0])).toBe(9_600);
    expect(Math.max(...sounds[0].slice(-16_000))).toBeGreaterThan(0.29);
    say(3000);
    expect(pl.silentMs).toBe(3000);
  });

  it('push-to-talk: a muted microphone forgets what was being said', () => {
    const { pl, sounds, say } = listening();
    pl.setPushToTalk(true);
    pl.startPush();
    say(500);
    pl.setMuted(true);
    pl.stopPush();
    say(500);
    pl.setMuted(false);
    say(500);
    expect(sounds).toHaveLength(0);
  });

  it('the way of listening can change while the microphone is open', () => {
    const { pl, sounds, say } = listening();
    say(300, 0);
    pl.setPushToTalk(true);
    say(2000, 0.5);
    pl.startPush();
    say(400, 0.4);
    pl.setPushToTalk(false);
    say(700, 0);
    expect(sounds).toHaveLength(0);
    say(500, 0.1);
    say(300, 0);
    expect(sounds).toHaveLength(1);
    expect(ms(sounds[0])).toBe(200 + 500 + 200);
    expect(Math.max(...sounds[0])).toBeCloseTo(0.1, 2);
  });
});

describe('speech synthesis reliability (Windows Chromium)', () => {
  const voice = (name: string, lang: string, localService: boolean, isDefault = false): SpeechSynthesisVoice =>
    ({ name, lang, localService, default: isDefault, voiceURI: name }) as SpeechSynthesisVoice;

  function mockBrowserSpeech(initialVoices: SpeechSynthesisVoice[] = []) {
    let voices = initialVoices;
    const spoken: FakeUtterance[] = [];
    const voiceListeners: Array<() => void> = [];
    const synth = {
      speaking: false,
      pending: false,
      paused: false,
      getVoices: vi.fn(() => voices),
      speak: vi.fn((u: FakeUtterance) => {
        spoken.push(u);
      }),
      cancel: vi.fn(() => {
        synth.speaking = false;
        synth.pending = false;
      }),
      resume: vi.fn(() => {
        synth.paused = false;
      }),
      addEventListener: vi.fn((ev: string, fn: () => void) => {
        if (ev === 'voiceschanged') voiceListeners.push(fn);
      }),
      removeEventListener: vi.fn(),
      onvoiceschanged: null as (() => void) | null,
    };

    class FakeUtterance {
      text: string;
      lang = '';
      voice: SpeechSynthesisVoice | null = null;
      rate = 1;
      volume = 1;
      onend: (() => void) | null = null;
      onerror: ((ev?: unknown) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    vi.stubGlobal('window', {
      speechSynthesis: synth,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    resetSpeechForTests();

    return {
      synth,
      spoken,
      setVoices(next: SpeechSynthesisVoice[]) {
        voices = next;
        for (const fn of voiceListeners) fn();
      },
    };
  }

  afterEach(() => {
    resetSpeechForTests();
    tellSpeech(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('pickVoice prefers natural/Google English voices, respects explicit selection, and falls back safely', () => {
    const greekLocal = voice('Microsoft Stefanos', 'el-GR', true, true);
    const enAna = voice('Microsoft Ana Online (Natural) - English (United States)', 'en-US', false, false);
    const enNatural = voice('Microsoft Aria Online (Natural) - English (United States)', 'en-US', false, false);
    const enGoogle = voice('Google US English', 'en-US', false, false);
    const enLocalGb = voice('Microsoft George', 'en-GB', true, false);
    const deLocal = voice('Microsoft Hedda', 'de-DE', true, true);

    expect(pickVoice([greekLocal, enLocalGb, enAna, enNatural], 'el')?.name).toBe(enNatural.name);
    expect(pickVoice([greekLocal, enLocalGb, enGoogle], 'el')?.name).toBe('Google US English');
    expect(pickVoice([greekLocal, enLocalGb, enNatural], 'el', 'Microsoft George')?.name).toBe('Microsoft George');
    expect(pickVoice([greekLocal], 'el')?.name).toBe('Microsoft Stefanos');
    expect(pickVoice([deLocal], 'en')?.name).toBe('Microsoft Hedda');
    expect(pickVoice([], 'el')).toBeUndefined();

    const ranked = rankEnglishVoices([greekLocal, enLocalGb, enAna, enNatural, enGoogle]);
    expect(ranked.map((v) => v.name)).toEqual([enGoogle.name, enNatural.name, enAna.name, enLocalGb.name]);
  });

  it('queues bot reply after Blindfold user confirmation without cutting it off, keeping mic muted across both', () => {
    vi.useFakeTimers();
    const { synth, spoken } = mockBrowserSpeech([voice('Microsoft Aria Online (Natural)', 'en-US', false)]);
    const muteEvents: boolean[] = [];
    tellSpeech((m) => muteEvents.push(m));

    speakMove('e4', 'el');
    expect(spoken).toHaveLength(1);
    expect(spoken[0].text).toBe('e 4');
    expect(muteEvents).toEqual([true]);

    // Bot responds while user's move confirmation is still playing
    speakMove('c5', 'el', { queue: true });
    expect(synth.cancel).not.toHaveBeenCalled();
    expect(spoken).toHaveLength(1);

    // First utterance ends -> waits 160ms -> plays queued bot move, mic stays muted until second finishes
    spoken[0].onend?.();
    expect(muteEvents).toEqual([true]);
    vi.advanceTimersByTime(160);
    expect(spoken).toHaveLength(2);
    expect(spoken[1].text).toBe('c 5');
    expect(muteEvents).toEqual([true]);

    spoken[1].onend?.();
    expect(muteEvents).toEqual([true, false]);
  });

  it('speakAskOptions and speakPrompt announce Blindfold dialogue and respect setPreferredVoice', () => {
    const enLocal = voice('Microsoft George', 'en-GB', true);
    const enNatural = voice('Microsoft Aria Online (Natural)', 'en-US', false);
    const { spoken } = mockBrowserSpeech([enLocal, enNatural]);
    const muteEvents: boolean[] = [];
    tellSpeech((m) => muteEvents.push(m));

    setPreferredVoice('Microsoft George');
    speakAskOptions(['Bb4', 'Bd4'], 'el');
    expect(spoken).toHaveLength(1);
    expect(spoken[0].voice?.name).toBe('Microsoft George');
    expect(spoken[0].text).toBe('Did you mean Bishop b 4 or Bishop d 4? Say one or two.');
    expect(muteEvents).toEqual([true]);
    spoken[0].onend?.();
    expect(muteEvents).toEqual([true, false]);

    speakPrompt("Didn't catch that, say again.", 'Δεν το κατάλαβα, πες το ξανά.', 'el');
    expect(spoken).toHaveLength(2);
    expect(spoken[1].text).toBe("Didn't catch that, say again.");
    spoken[1].onend?.();
    expect(muteEvents).toEqual([true, false, true, false]);
  });

  it('speaks natural English even when getVoices() is initially empty and skips cancel() when idle', () => {
    const { synth, spoken } = mockBrowserSpeech([]);
    const muteEvents: boolean[] = [];
    tellSpeech((m) => muteEvents.push(m));

    speakMove('Bxc4+', 'el');

    expect(synth.cancel).not.toHaveBeenCalled();
    expect(synth.resume).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(1);
    expect(spoken[0].text).toBe('Bishop takes c 4, check');
    expect(spoken[0].lang).toBe('en-US');
    expect(muteEvents).toEqual([true]);

    spoken[0].onend?.();
    expect(muteEvents).toEqual([true, false]);
  });

  it('waits 45ms after cancel() when already speaking so Chromium does not swallow speak()', () => {
    vi.useFakeTimers();
    const { synth, spoken } = mockBrowserSpeech([voice('Google US English', 'en-US', false)]);
    synth.speaking = true;

    speakMove('O-O', 'el');
    expect(synth.cancel).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(0);

    vi.advanceTimersByTime(44);
    expect(spoken).toHaveLength(0);

    vi.advanceTimersByTime(1);
    expect(synth.resume).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(1);
    expect(spoken[0].text).toBe('castles kingside');
  });

  it('unmutes the microphone via the 4500ms fallback timeout if Chromium drops onend', () => {
    vi.useFakeTimers();
    const { spoken } = mockBrowserSpeech([voice('Microsoft Zira', 'en-US', true)]);
    const muteEvents: boolean[] = [];
    tellSpeech((m) => muteEvents.push(m));

    speakMove('Nf3', 'el');
    expect(spoken).toHaveLength(1);
    expect(spoken[0].text).toBe('Knight f 3');
    expect(muteEvents).toEqual([true]);

    vi.advanceTimersByTime(4499);
    expect(muteEvents).toEqual([true]);

    vi.advanceTimersByTime(1);
    expect(muteEvents).toEqual([true, false]);
  });

  it('retries with local voice if a remote cloud English voice fails offline', () => {
    const greekLocal = voice('Microsoft Stefanos', 'el-GR', true, true);
    const enRemote = voice('Google US English', 'en-US', false, false);
    const { spoken } = mockBrowserSpeech([greekLocal, enRemote]);
    const muteEvents: boolean[] = [];
    tellSpeech((m) => muteEvents.push(m));

    speakMove('Nf3', 'el');
    expect(spoken).toHaveLength(1);
    expect(spoken[0].voice?.name).toBe('Google US English');
    expect(spoken[0].text).toBe('Knight f 3');

    spoken[0].onerror?.({ error: 'network' });
    expect(spoken).toHaveLength(2);
    expect(spoken[1].voice?.name).toBe('Microsoft Stefanos');
    expect(spoken[1].text).toBe('Ίππος ζήτα 3');
    expect(muteEvents).toEqual([true]);

    spoken[1].onend?.();
    expect(muteEvents).toEqual([true, false]);
  });

  it('unlockSpeech warms up speechSynthesis once and picks up voices arriving via voiceschanged', () => {
    const { synth, spoken, setVoices } = mockBrowserSpeech([]);
    unlockSpeech();
    unlockSpeech();
    expect(spoken).toHaveLength(1);
    expect(spoken[0].volume).toBe(0);
    expect(synth.resume).toHaveBeenCalledTimes(2);

    setVoices([voice('Microsoft Zira', 'en-US', true)]);
    speakMove('e4', 'el');
    expect(spoken).toHaveLength(2);
    expect(spoken[1].voice?.name).toBe('Microsoft Zira');
    expect(spoken[1].text).toBe('e 4');

    cancelSpeech();
  });
});
