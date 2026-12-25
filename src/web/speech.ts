/**
 * Spoken move announcements and Blindfold voice prompts using the browser's built-in SpeechSynthesis.
 * Hardened for Chrome/Edge on Windows (including non-English Windows installs):
 * - Caches voices via getVoices() + voiceschanged and notifies UI subscribers.
 * - Prefers natural English voices (Microsoft Natural / Neural / Google US/UK) over robotic defaults,
 *   supports an explicit user-selected voice, and automatically falls back to a local voice if an online voice fails.
 * - Avoids Chromium's silent-drop bug by skipping cancel() when idle, delaying 45 ms after cancel(),
 *   calling resume(), and holding a reference to the active utterance until onend/onerror.
 * - Supports queueing (e.g. confirming the user's Blindfold move right before announcing the bot's reply)
 *   while keeping the microphone muted across the whole sequence with a safety timeout fallback.
 */
import { askPromptSpeech, sanToSpeech } from '../core/assistant/speechMove.ts';
import type { AppLang } from '../core/lang.ts';

interface PendingSpeech {
  textEn: string;
  textEl: string;
  lang: AppLang;
}

let speechObserver: ((speaking: boolean) => void) | null = null;
let micMuted = false;
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
let delayTimer: ReturnType<typeof setTimeout> | undefined;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let queuedSpeech: PendingSpeech | null = null;
let activeSeq = 0;
let cachedVoices: SpeechSynthesisVoice[] = [];
let preferredVoiceName = '';
let listenersBound = false;
let unlocked = false;
const voiceSubscribers = new Set<() => void>();

const canSpeak = (): boolean =>
  typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

const normLang = (v: SpeechSynthesisVoice): string => (v.lang || '').toLowerCase().replace('_', '-');
const isEnVoice = (v: SpeechSynthesisVoice): boolean => normLang(v).startsWith('en');
const isPreferredEnLang = (v: SpeechSynthesisVoice): boolean => {
  const l = normLang(v);
  return l === 'en-us' || l === 'en-gb';
};
const isNaturalVoice = (v: SpeechSynthesisVoice): boolean => /\b(natural|neural|google|enhanced|premium)\b/i.test(v.name || '');
const isFlagshipNatural = (v: SpeechSynthesisVoice): boolean =>
  /\b(google\s+(us|uk)\s+english|aria|jenny|guy|andrew|emma|brian|ava|sonia|ryan|libby)\b/i.test(v.name || '');

function notifyVoiceSubscribers(): void {
  for (const fn of voiceSubscribers) {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  }
}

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
  const onVoicesChanged = () => {
    refreshVoices();
    notifyVoiceSubscribers();
  };
  try {
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', onVoicesChanged);
    } else {
      synth.onvoiceschanged = onVoicesChanged;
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

/** Subscribes to browser `voiceschanged` updates so UI dropdowns refresh once voices finish loading. */
export function subscribeVoices(cb: () => void): () => void {
  if (canSpeak()) bindBrowserHooks();
  voiceSubscribers.add(cb);
  return () => {
    voiceSubscribers.delete(cb);
  };
}

/** Sets or clears the preferred SpeechSynthesis voice name/URI chosen by the user (`''` = automatic). */
export function setPreferredVoice(name: string): void {
  preferredVoiceName = (name || '').trim();
}

/** Returns the currently stored user voice preference (`''` = automatic). */
export function getPreferredVoice(): string {
  return preferredVoiceName;
}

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
 * Ranks available English voices with natural voices (Microsoft Natural / Neural / Google US/UK) first,
 * followed by local English voices and other English voices.
 */
export function rankEnglishVoices(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  const rank = (v: SpeechSynthesisVoice): number => {
    const nat = isNaturalVoice(v);
    const pref = isPreferredEnLang(v);
    if (nat && pref && isFlagshipNatural(v)) return 0;
    if (nat && pref) return 1;
    if (nat) return 2;
    if (v.localService && pref) return 3;
    if (v.localService) return 4;
    if (pref) return 5;
    return 6;
  };
  const seen = new Set<string>();
  const out: SpeechSynthesisVoice[] = [];
  for (const v of voices) {
    if (!isEnVoice(v)) continue;
    const key = v.voiceURI || v.name;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** Returns the browser's ranked English voices (for the voice selector dropdown). */
export function listEnglishVoices(): SpeechSynthesisVoice[] {
  if (!canSpeak()) return [];
  bindBrowserHooks();
  return rankEnglishVoices(refreshVoices());
}

/**
 * Picks the best available voice for chess speech:
 * 1) Explicit user choice (if still present in `voices`)
 * 2) Natural / Neural / Google English voice (en-US / en-GB preferred, then any en)
 * 3) Local English voice (en-US / en-GB preferred, then any en)
 * 4) Any other English voice
 * 5) Greek voice (only when UI is Greek and no English voice exists on the system)
 * 6) System default voice or first available voice
 * Returns undefined if voices have not loaded yet (caller still speaks using u.lang = 'en-US').
 */
export function pickVoice(
  voices: readonly SpeechSynthesisVoice[],
  lang: AppLang = 'en',
  preferredName: string = preferredVoiceName,
): SpeechSynthesisVoice | undefined {
  if (!voices.length) return undefined;
  const pref = preferredName.trim();
  if (pref) {
    const chosen = voices.find((v) => v.name === pref || v.voiceURI === pref);
    if (chosen) return chosen;
  }

  const enRanked = rankEnglishVoices(voices);
  if (enRanked.length > 0) return enRanked[0];

  const isEl = (v: SpeechSynthesisVoice) => normLang(v).startsWith('el');
  return (
    (lang === 'el' ? voices.find((v) => v.localService && isEl(v)) ?? voices.find((v) => isEl(v)) : undefined) ??
    voices.find((v) => v.default && v.localService) ??
    voices.find((v) => v.default) ??
    voices.find((v) => v.localService) ??
    voices[0]
  );
}

function setSpeechMuted(muted: boolean): void {
  if (micMuted === muted) return;
  micMuted = muted;
  speechObserver?.(muted);
}

/** Registers the voice-move microphone listener to be muted whenever speech plays. */
export function tellSpeech(cb: ((speaking: boolean) => void) | null): void {
  speechObserver = cb;
  if (cb && micMuted) cb(true);
}

function finish(seq: number): void {
  if (seq !== activeSeq) return;
  clearTimeout(fallbackTimer);
  clearTimeout(delayTimer);
  fallbackTimer = undefined;
  delayTimer = undefined;
  activeUtterance = null;
  const next = queuedSpeech;
  if (next) {
    queuedSpeech = null;
    delayTimer = setTimeout(() => {
      delayTimer = undefined;
      startUtterance(next, false);
    }, 160);
    return;
  }
  setSpeechMuted(false);
}

/** Stops any ongoing or queued speech announcement and unmutes the microphone. */
export function cancelSpeech(): void {
  activeSeq++;
  queuedSpeech = null;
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
  setSpeechMuted(false);
}

function startUtterance(item: PendingSpeech, cancelIfBusy: boolean): void {
  if (!canSpeak()) return;
  bindBrowserHooks();
  unlocked = true;
  const synth = window.speechSynthesis;
  const voices = refreshVoices();
  const voice = pickVoice(voices, item.lang);
  const initialGreek = Boolean(voice && normLang(voice).startsWith('el'));
  const initialText = initialGreek ? item.textEl : item.textEn;
  if (!initialText.trim()) {
    setSpeechMuted(false);
    return;
  }

  const seq = ++activeSeq;
  clearTimeout(fallbackTimer);
  clearTimeout(delayTimer);
  fallbackTimer = undefined;
  delayTimer = undefined;

  const busy = cancelIfBusy && Boolean(synth.speaking || synth.pending);
  if (busy) {
    try {
      synth.cancel();
    } catch {
      // ignore
    }
  }

  setSpeechMuted(true);

  const buildUtterance = (v: SpeechSynthesisVoice | undefined, allowLocalFallback: boolean): SpeechSynthesisUtterance | null => {
    const useGreekText = Boolean(v && normLang(v).startsWith('el'));
    const text = useGreekText ? item.textEl : item.textEn;
    if (!text.trim()) return null;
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
        const localVoice = pickVoice(refreshVoices().filter((x) => x.localService), item.lang, '');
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
  const timeoutMs = Math.max(4500, Math.min(9000, initialText.length * 120));
  fallbackTimer = setTimeout(() => finish(seq), timeoutMs);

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

function speakItem(item: PendingSpeech, queue = false): void {
  if (!canSpeak()) return;
  if (!item.textEn.trim() && !item.textEl.trim()) return;
  if (queue && (activeUtterance || delayTimer !== undefined)) {
    queuedSpeech = item;
    return;
  }
  queuedSpeech = null;
  startUtterance(item, true);
}

/**
 * Announces a SAN move aloud in natural phrasing (e.g. "Knight f 3", "Bishop takes c 4", "castles kingside")
 * and temporarily mutes the voice-move microphone until playback ends (with a safety timeout fallback).
 * Set `queue: true` to speak right after an ongoing move confirmation without cutting it off.
 */
export function speakMove(san: string, lang: AppLang = 'en', options?: { queue?: boolean }): void {
  const textEn = sanToSpeech(san, 'en');
  const textEl = sanToSpeech(san, 'el');
  if (!textEn) return;
  speakItem({ textEn, textEl, lang }, options?.queue === true);
}

/** Speaks a short Blindfold voice prompt aloud (auto-muting the microphone until playback finishes). */
export function speakPrompt(textEn: string, textEl: string = textEn, lang: AppLang = 'en', options?: { queue?: boolean }): void {
  speakItem({ textEn, textEl, lang }, options?.queue === true);
}

/** Speaks a Blindfold disambiguation question for 2-3 candidate SAN moves (auto-muting the microphone). */
export function speakAskOptions(sans: readonly string[], lang: AppLang = 'en'): void {
  const textEn = askPromptSpeech(sans, 'en');
  const textEl = askPromptSpeech(sans, 'el');
  if (!textEn) return;
  speakItem({ textEn, textEl, lang }, false);
}

/** Test helper: resets cached voices, preferred voice, queue, and unlock flag between unit tests. */
export function resetSpeechForTests(): void {
  cancelSpeech();
  cachedVoices = [];
  preferredVoiceName = '';
  listenersBound = false;
  unlocked = false;
  voiceSubscribers.clear();
}
