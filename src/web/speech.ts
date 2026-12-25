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

const canSpeak = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
// the browser loads the list of voices after the first time it is asked
if (canSpeak()) window.speechSynthesis.getVoices();

/** Only voices of this computer: the others would send the move to a server to be read. */
const voiceFor = (lang: 'el' | 'en'): SpeechSynthesisVoice | undefined =>
  window.speechSynthesis.getVoices().find((v) => v.localService && v.lang.toLowerCase().startsWith(lang));

/** Announces a SAN move aloud and temporarily mutes the voice-move microphone until playback ends. */
export function speakMove(san: string, lang: AppLang = 'en'): void {
  if (!canSpeak()) return;
  const synth = window.speechSynthesis;
  const greek = lang === 'el' ? voiceFor('el') : undefined;
  const voice = greek ?? voiceFor('en');
  const text = sanToSpeech(san, greek ? 'el' : 'en');
  if (!voice || !text) return;

  const seq = ++activeSeq;
  clearTimeout(fallbackTimer);
  try {
    synth.cancel();
  } catch {
    // ignore
  }
  speechObserver?.(true);

  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = 1.05;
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
