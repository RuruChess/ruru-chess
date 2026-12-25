/**
 * Spoken move announcements using the browser's built-in SpeechSynthesis.
 * Hardened for Chrome/Edge on Windows (including non-English Windows installs):
 * - Caches voices via getVoices() + voiceschanged and falls back cleanly (English -> system default -> OS default).
 * - Avoids Chromium's silent-drop bug by skipping cancel() when idle, delaying 45 ms after cancel(),
 *   calling resume(), and holding a reference to the active utterance until onend/onerror.
 * - Unlocks SpeechSynthesis on the first user gesture and guarantees microphone unmute via a safety timeout.
 */
import { sanToSpeech } from '../core/assistant/speechMove.ts';
import type { AppLang } from '../core/lang.ts';

let speechObserver: ((speaking: boolean) => void) | null = null;
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
let delayTimer: ReturnType<typeof setTimeout> | undefined;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let activeSeq = 0;
let cachedVoices: SpeechSynthesisVoice[] = [];
let listenersBound = false;
let unlocked = false;

const canSpeak = (): boolean =>
  typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

function refreshVoices(): SpeechSynthesisVoice[] {
  if (!canSpeak()) return [];
  try {
    const list = window.speechSynthesis.getVoices();
    if (list.length > 0) cachedVoices = list;
    return cachedVoices;
  } catch {
    return cachedVoices;
  }
}

function bindBrowserHooks(): void {
  if (listenersBound || !canSpeak()) return;
  listenersBound = true;
  const synth = window.speechSynthesis;
  refreshVoices();
  try {
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', () => {
        refreshVoices();
      });
    } else {
      synth.onvoiceschanged = () => {
        refreshVoices();
      };
    }
  } catch {
    // ignore environments with read-only speechSynthesis
  }
  const onGesture = () => {
    unlockSpeech();
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  };
  try {
    window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onGesture, { capture: true, passive: true });
  } catch {
    // ignore non-DOM environments
  }
}

if (canSpeak()) bindBrowserHooks();

/**
 * Unlocks Chromium SpeechSynthesis inside a user gesture (click, key press, move, or mic press)
 * so subsequent async bot-move announcements are never silently blocked.
 */
export function unlockSpeech(): void {
  if (!canSpeak()) return;
  bindBrowserHooks();
  const synth = window.speechSynthesis;
  refreshVoices();
  try {
    synth.resume();
  } catch {
    // ignore
  }
  if (unlocked) return;
  unlocked = true;
  if (!synth.speaking && !synth.pending) {
    try {
      const warm = new SpeechSynthesisUtterance(' ');
      warm.volume = 0;
      warm.rate = 10;
      synth.speak(warm);
    } catch {
      // ignore warm-up errors
    }
  }
}

/**
 * Picks the clearest available voice for chess moves:
 * 1) Local English voice (preferring en-US / en-GB)
 * 2) Any English voice
 * 3) Local Greek voice (only when UI is Greek and no English voice exists on the system)
 * 4) System default voice or first available voice
 * Returns undefined if voices have not loaded yet (caller still speaks using u.lang = 'en-US').
 */
export function pickVoice(voices: readonly SpeechSynthesisVoice[], lang: AppLang = 'en'): SpeechSynthesisVoice | undefined {
  if (!voices.length) return undefined;
  const norm = (v: SpeechSynthesisVoice) => (v.lang || '').toLowerCase().replace('_', '-');
  const isEn = (v: SpeechSynthesisVoice) => norm(v).startsWith('en');
  const isPreferredEn = (v: SpeechSynthesisVoice) => {
    const l = norm(v);
    return l === 'en-us' || l === 'en-gb';
  };
  const isEl = (v: SpeechSynthesisVoice) => norm(v).startsWith('el');

  return (
    voices.find((v) => v.localService && isPreferredEn(v)) ??
    voices.find((v) => v.localService && isEn(v)) ??
    voices.find((v) => isPreferredEn(v)) ??
    voices.find((v) => isEn(v)) ??
    (lang === 'el' ? voices.find((v) => v.localService && isEl(v)) ?? voices.find((v) => isEl(v)) : undefined) ??
    voices.find((v) => v.default && v.localService) ??
    voices.find((v) => v.default) ??
    voices.find((v) => v.localService) ??
    voices[0]
  );
}

/** Registers the voice-move microphone listener to be muted whenever speech plays. */
export function tellSpeech(cb: ((speaking: boolean) => void) | null): void {
  speechObserver = cb;
  if (cb && activeUtterance) cb(true);
}

function finish(seq: number): void {
  if (seq !== activeSeq) return;
  clearTimeout(fallbackTimer);
  clearTimeout(delayTimer);
  fallbackTimer = undefined;
  delayTimer = undefined;
  activeUtterance = null;
  speechObserver?.(false);
}

/** Stops any ongoing spoken move announcement and unmutes the microphone. */
export function cancelSpeech(): void {
  activeSeq++;
  clearTimeout(fallbackTimer);
  clearTimeout(delayTimer);
  fallbackTimer = undefined;
  delayTimer = undefined;
  activeUtterance = null;
  if (canSpeak()) {
    try {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore synthesis errors
    }
  }
  speechObserver?.(false);
}

/**
 * Announces a SAN move aloud in natural phrasing (e.g. "Knight f 3", "Bishop takes c 4", "castles kingside")
 * and temporarily mutes the voice-move microphone until playback ends (with a safety timeout fallback).
 */
export function speakMove(san: string, lang: AppLang = 'en'): void {
  if (!canSpeak()) return;
  bindBrowserHooks();
  unlocked = true;
  const synth = window.speechSynthesis;
  const voices = refreshVoices();
  const voice = pickVoice(voices, lang);
  const initialGreek = Boolean(voice && (voice.lang || '').toLowerCase().startsWith('el'));
  if (!sanToSpeech(san, initialGreek ? 'el' : 'en')) return;

  const seq = ++activeSeq;
  clearTimeout(fallbackTimer);
  clearTimeout(delayTimer);
  fallbackTimer = undefined;
  delayTimer = undefined;

  const busy = Boolean(synth.speaking || synth.pending);
  if (busy) {
    try {
      synth.cancel();
    } catch {
      // ignore
    }
  }

  speechObserver?.(true);

  const buildUtterance = (v: SpeechSynthesisVoice | undefined, allowLocalFallback: boolean): SpeechSynthesisUtterance | null => {
    const useGreekText = Boolean(v && (v.lang || '').toLowerCase().startsWith('el'));
    const text = sanToSpeech(san, useGreekText ? 'el' : 'en');
    if (!text) return null;
    const u = new SpeechSynthesisUtterance(text);
    if (v) {
      u.voice = v;
      u.lang = v.lang;
    } else {
      u.lang = 'en-US';
    }
    u.rate = 1.02;
    u.volume = 1;
    u.onend = () => finish(seq);
    u.onerror = (ev) => {
      if (seq !== activeSeq) return;
      const err = (ev as SpeechSynthesisErrorEvent | undefined)?.error;
      if (allowLocalFallback && v && !v.localService && err !== 'canceled' && err !== 'interrupted') {
        const localVoice = pickVoice(refreshVoices().filter((x) => x.localService), lang);
        const retry = buildUtterance(localVoice, false);
        if (retry) {
          activeUtterance = retry;
          try {
            synth.resume();
            synth.speak(retry);
            return;
          } catch {
            // fall through to finish
          }
        }
      }
      finish(seq);
    };
    return u;
  };

  const u = buildUtterance(voice, true);
  if (!u) {
    finish(seq);
    return;
  }
  activeUtterance = u;

  // Guard against Chromium dropping onend so the microphone never stays permanently muted
  fallbackTimer = setTimeout(() => finish(seq), 4500);

  const startNow = () => {
    if (seq !== activeSeq) return;
    try {
      synth.resume();
      synth.speak(u);
    } catch {
      finish(seq);
    }
  };

  // Chromium silently swallows speak() when called synchronously right after cancel()
  if (busy) delayTimer = setTimeout(startNow, 45);
  else startNow();
}

/** Test helper: resets cached voices and unlock flag between unit tests. */
export function resetSpeechForTests(): void {
  cancelSpeech();
  cachedVoices = [];
  listenersBound = false;
  unlocked = false;
}
