/**
 * Spoken move announcements using the browser's built-in SpeechSynthesis.
 * Automatically notifies the voice-move microphone listener so the mic stays muted
 * while the app speaks an opponent move (preventing self-triggering).
 */
import { sanToSpeech } from '../core/assistant/speechMove.ts';
import type { AppLang } from '../core/lang.ts';

let speechObserver: ((speaking: boolean) => void) | null = null;
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
let activeSeq = 0;

/** Registers the voice-move microphone listener to be muted whenever speech plays. */
export function tellSpeech(cb: ((speaking: boolean) => void) | null): void {
  speechObserver = cb;
}

function finish(seq: number): void {
  if (seq !== activeSeq) return;
  clearTimeout(fallbackTimer);
  fallbackTimer = undefined;
  speechObserver?.(false);
}

/** Stops any ongoing spoken move announcement and unmutes the microphone. */
export function cancelSpeech(): void {
  activeSeq++;
  clearTimeout(fallbackTimer);
  fallbackTimer = undefined;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore synthesis errors
    }
  }
  speechObserver?.(false);
}

/** Announces a SAN move aloud and temporarily mutes the voice-move microphone until playback ends. */
export function speakMove(san: string, lang: AppLang = 'en'): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return;
  const synth = window.speechSynthesis;
  const wantEl = lang === 'el';
  const voices = synth.getVoices?.() ?? [];
  const hasElVoice = wantEl && voices.some((v) => v.lang.toLowerCase().startsWith('el'));
  const spokenLang: 'el' | 'en' = hasElVoice ? 'el' : 'en';
  const text = sanToSpeech(san, spokenLang);
  if (!text) return;

  const seq = ++activeSeq;
  clearTimeout(fallbackTimer);
  try {
    synth.cancel();
  } catch {
    // ignore
  }
  speechObserver?.(true);

  const u = new SpeechSynthesisUtterance(text);
  u.lang = spokenLang === 'el' ? 'el-GR' : 'en-US';
  u.rate = 1.05;
  const match = voices.find((v) => v.lang.toLowerCase().startsWith(spokenLang));
  if (match) u.voice = match;
  u.onend = () => finish(seq);
  u.onerror = () => finish(seq);
  // guard against browsers that drop onend
  fallbackTimer = setTimeout(() => finish(seq), 4500);
  try {
    synth.speak(u);
  } catch {
    finish(seq);
  }
}
