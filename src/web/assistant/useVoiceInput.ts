/**
 * Push-to-Talk Voice Input hook for Ruru Assistant (Phase 4).
 * Dual-mode architecture:
 * 1. Primary (Gemini / OpenAI configured): Records compressed WebM/Opus via `MediaRecorder`
 *    and sends to local `POST /api/assistant/transcribe` (100% multilingual, works in Electron & all browsers).
 * 2. Fallback (Ollama / Anthropic / Offline / No key): Uses browser `SpeechRecognition` / `webkitSpeechRecognition`
 *    with local `normalizeSpokenChessInPrompt` so bare spoken moves still work offline!
 * Guarantees strict MediaStreamTrack cleanup on stop, cancel, error, or unmount.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeSpokenChessInPrompt } from '../../core/assistant/voiceChess.ts';
import { api } from '../api.ts';
import { L, language } from '../i18n.ts';

export type VoiceState = 'idle' | 'recording' | 'transcribing';

const SPEECH_LOCALE: Record<string, string> = {
  el: 'el-GR',
  en: 'en-US',
  fr: 'fr-FR',
  de: 'de-DE',
  es: 'es-ES',
  pt: 'pt-BR',
  ru: 'ru-RU',
  uk: 'uk-UA',
  tr: 'tr-TR',
  uz: 'uz-UZ',
  zh: 'zh-CN',
};

const MAX_RECORD_SEC = 30;

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function getSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof ctor === 'function' ? (ctor as new () => BrowserSpeechRecognition) : null;
}

export function supportsMediaRecorder(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined';
}

export function supportsBrowserSpeech(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Audio read error'));
    reader.readAsDataURL(blob);
  });
}

function pickRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  for (const cand of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported(cand)) return cand;
  }
  return '';
}

export function useVoiceInput(opts: {
  canServerTranscribe: boolean;
  fen?: string;
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
}) {
  const [state, setState] = useState<VoiceState>('idle');
  const [seconds, setSeconds] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const speechRef = useRef<BrowserSpeechRecognition | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef<number>(0);
  const cancelledRef = useRef<boolean>(false);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const stopTracks = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    if (speechRef.current) {
      try {
        speechRef.current.abort();
      } catch {
        // ignore
      }
      speechRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    chunksRef.current = [];
    stopTracks();
    setState('idle');
    setSeconds(0);
  }, [stopTracks]);

  useEffect(() => () => cancel(), [cancel]);

  const stop = useCallback(() => {
    if (speechRef.current) {
      try {
        speechRef.current.stop();
      } catch {
        // ignore
      }
      return;
    }
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      try {
        recorderRef.current.stop();
      } catch {
        stopTracks();
        setState('idle');
      }
    }
  }, [stopTracks]);

  const start = useCallback(async () => {
    if (state !== 'idle') return;
    cancelledRef.current = false;
    setSeconds(0);

    const { canServerTranscribe, fen, onTranscript, onError } = optsRef.current;

    // Primary mode: MediaRecorder -> local /api/assistant/transcribe (Gemini native audio / OpenAI Whisper)
    if (canServerTranscribe && supportsMediaRecorder()) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelledRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        chunksRef.current = [];
        const mime = pickRecorderMime();
        const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        recorderRef.current = rec;
        startedAtRef.current = Date.now();

        rec.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        rec.onstop = () => {
          const wasCancelled = cancelledRef.current;
          const elapsedMs = Date.now() - startedAtRef.current;
          const parts = chunksRef.current;
          const actualMime = rec.mimeType || mime || 'audio/webm';
          recorderRef.current = null;
          chunksRef.current = [];
          stopTracks();

          if (wasCancelled) {
            setState('idle');
            setSeconds(0);
            return;
          }
          if (elapsedMs < 250 || !parts.length) {
            setState('idle');
            setSeconds(0);
            onError(L('Πολύ σύντομη εγγραφή ήχου.', 'Recording was too short.'));
            return;
          }

          setState('transcribing');
          const blob = new Blob(parts, { type: actualMime });
          void blobToBase64(blob)
            .then((audioBase64) =>
              api.post<{ ok: boolean; text: string }>('/api/assistant/transcribe', {
                audioBase64,
                mimeType: actualMime,
                lang: language(),
                ...(fen ? { fen } : {}),
              }),
            )
            .then((res) => {
              if (cancelledRef.current) return;
              const text = (res.text ?? '').trim();
              if (!text) {
                onError(L('Δεν ακούστηκε καθαρή ομιλία.', 'No clear speech was detected.'));
                return;
              }
              onTranscript(text);
            })
            .catch((err) => {
              if (!cancelledRef.current) onError((err as Error).message);
            })
            .finally(() => {
              setState('idle');
              setSeconds(0);
            });
        };

        rec.start(250);
        setState('recording');
        timerRef.current = setInterval(() => {
          const sec = Math.floor((Date.now() - startedAtRef.current) / 1000);
          setSeconds(sec);
          if (sec >= MAX_RECORD_SEC) stop();
        }, 300);
        return;
      } catch (err) {
        stopTracks();
        setState('idle');
        const name = (err as { name?: string })?.name ?? '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          onError(L('Δεν δόθηκε άδεια χρήσης μικροφώνου.', 'Microphone permission was denied.'));
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          onError(L('Δεν βρέθηκε μικρόφωνο στη συσκευή.', 'No microphone device was found.'));
        } else {
          onError((err as Error).message || L('Αποτυχία έναρξης μικροφώνου.', 'Could not start microphone.'));
        }
        return;
      }
    }

    // Fallback mode: Browser SpeechRecognition (works for Ollama / Claude / Offline bare moves)
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      onError(
        L(
          'Για φωνητική αναγνώριση ρύθμισε Gemini ή OpenAI στις Ρυθμίσεις Βοηθού AI (ή άνοιξε σε Chrome/Edge).',
          'For voice input, configure Gemini or OpenAI in AI Assistant Settings (or use Chrome/Edge).',
        ),
      );
      return;
    }

    try {
      const sr = new Ctor();
      speechRef.current = sr;
      sr.lang = SPEECH_LOCALE[language()] ?? 'en-US';
      sr.continuous = false;
      sr.interimResults = false;
      sr.maxAlternatives = 1;
      startedAtRef.current = Date.now();
      let gotResult = false;

      sr.onresult = (ev) => {
        if (cancelledRef.current) return;
        const pieces: string[] = [];
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r?.[0]?.transcript) pieces.push(r[0].transcript);
        }
        const raw = pieces.join(' ').trim();
        if (raw) {
          gotResult = true;
          onTranscript(normalizeSpokenChessInPrompt(raw, fen));
        }
      };

      sr.onerror = (ev) => {
        if (cancelledRef.current) return;
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          onError(L('Δεν δόθηκε άδεια χρήσης μικροφώνου.', 'Microphone permission was denied.'));
        } else if (ev.error === 'no-speech') {
          onError(L('Δεν ακούστηκε καθαρή ομιλία.', 'No clear speech was detected.'));
        } else if (ev.error !== 'aborted') {
          onError(`${L('Σφάλμα φωνής:', 'Voice error:')} ${ev.error}`);
        }
      };

      sr.onend = () => {
        speechRef.current = null;
        stopTracks();
        setState('idle');
        setSeconds(0);
        if (!gotResult && !cancelledRef.current) {
          // silence handled cleanly
        }
      };

      sr.start();
      setState('recording');
      timerRef.current = setInterval(() => {
        const sec = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setSeconds(sec);
        if (sec >= MAX_RECORD_SEC) stop();
      }, 300);
    } catch (err) {
      speechRef.current = null;
      stopTracks();
      setState('idle');
      onError((err as Error).message || L('Αποτυχία έναρξης μικροφώνου.', 'Could not start microphone.'));
    }
  }, [state, stop, stopTracks]);

  const toggle = useCallback(() => {
    if (state === 'recording') stop();
    else if (state === 'idle') void start();
  }, [state, start, stop]);

  const available = (opts.canServerTranscribe && supportsMediaRecorder()) || supportsBrowserSpeech();

  return { state, seconds, available, start, stop, cancel, toggle };
}
