/**
 * Hands-Free Continuous Live Voice Input hook for Ruru Assistant (Phase 4).
 * Zero-quota architecture:
 * 1. PRIMARY: Browser SpeechRecognition (`SpeechRecognition` / `webkitSpeechRecognition`) in continuous streaming mode!
 *    - Uses ZERO Gemini/OpenAI API requests (never hits Free Tier 15 RPM quota!).
 *    - Real-time interim preview as you speak + instant board execution on every pause!
 *    - Built-in neural speech detection (no false triggers on mouse clicks or fan noise).
 *    - Automatically stops on spoken stop phrases ("κλείσε το record", "κλείσε το μικρόφωνο", "stop listening")
 *      or after 25s of silence, or on clicking Mic / pressing Alt+M.
 * 2. FALLBACK: When a browser/runtime does not support Web Speech API (e.g. Firefox or Electron without Speech API),
 *    automatically uses `MediaRecorder` + sustained-speech VAD -> local `POST /api/assistant/transcribe` (Gemini / Whisper).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { isVoiceStopCommand, normalizeSpokenChessInPrompt } from '../../core/assistant/voiceChess.ts';
import { api } from '../api.ts';
import { L, language } from '../i18n.ts';

export type VoiceState = 'idle' | 'listening' | 'speaking' | 'transcribing';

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

const SILENCE_FLUSH_MS = 1200;
const MIN_SPEECH_DURATION_MS = 320;
const MAX_UTTERANCE_MS = 18_000;
const IDLE_SHUTOFF_MS = 25_000;
const SILENT_ROLL_MS = 5000;

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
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
  voiceLang?: 'el' | 'en';
  fen?: string;
  onTranscript: (text: string) => void;
  onNotice?: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [state, setState] = useState<VoiceState>('idle');
  const [seconds, setSeconds] = useState(0);
  const [interimText, setInterimText] = useState('');

  const activeRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const speechRef = useRef<BrowserSpeechRecognition | null>(null);
  const vadTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(0);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const cleanupHardware = useCallback(() => {
    if (vadTimerRef.current) {
      clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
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
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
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

  const stopSession = useCallback(
    (notice?: string) => {
      activeRef.current = false;
      cleanupHardware();
      setInterimText('');
      setState(inFlightRef.current > 0 ? 'transcribing' : 'idle');
      setSeconds(0);
      if (notice) optsRef.current.onNotice?.(notice);
    },
    [cleanupHardware],
  );

  useEffect(
    () => () => {
      activeRef.current = false;
      cleanupHardware();
    },
    [cleanupHardware],
  );

  const handleRecognizedText = useCallback(
    (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;
      if (isVoiceStopCommand(text)) {
        stopSession(L('Έκλεισε το μικρόφωνο.', 'Microphone turned off.'));
        return;
      }
      optsRef.current.onTranscript(text);
    },
    [stopSession],
  );

  const startServerFallback = useCallback(async () => {
    const { canServerTranscribe, onError } = optsRef.current;
    if (!canServerTranscribe || !supportsMediaRecorder()) {
      onError(
        L(
          'Για φωνητική αναγνώριση ρύθμισε Gemini ή OpenAI στις Ρυθμίσεις Βοηθού AI (ή άνοιξε σε Chrome/Edge).',
          'For voice input, configure Gemini or OpenAI in AI Assistant Settings (or use Chrome/Edge).',
        ),
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      activeRef.current = true;

      const mime = pickRecorderMime();
      let analyser: AnalyserNode | null = null;
      let samples: Float32Array<ArrayBuffer> | null = null;
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          src.connect(analyser);
          samples = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
        }
      } catch {
        analyser = null;
      }

      let noiseFloor = 0.015;
      let speechDetected = false;
      let speechMsAccum = 0;
      let speechStartedAt = 0;
      let lastSpeechAt = Date.now();
      let lastActivityAt = Date.now();
      let segmentStartedAt = Date.now();
      let discardNextStop = false;
      let manualFlushRequested = false;

      const beginSegment = () => {
        if (!activeRef.current || !streamRef.current) return;
        const chunks: Blob[] = [];
        const rec = mime ? new MediaRecorder(streamRef.current, { mimeType: mime }) : new MediaRecorder(streamRef.current);
        recorderRef.current = rec;
        speechDetected = false;
        speechMsAccum = 0;
        speechStartedAt = 0;
        segmentStartedAt = Date.now();
        discardNextStop = false;
        manualFlushRequested = false;

        rec.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        rec.onstop = () => {
          const hasRealSpeech = speechDetected && speechMsAccum >= MIN_SPEECH_DURATION_MS;
          const shouldDiscard = discardNextStop || (!hasRealSpeech && !manualFlushRequested);
          const actualMime = rec.mimeType || mime || 'audio/webm';
          const elapsed = Date.now() - segmentStartedAt;
          if (recorderRef.current === rec) recorderRef.current = null;

          if (activeRef.current) beginSegment();

          if (shouldDiscard || !chunks.length || elapsed < 300) {
            if (!activeRef.current && inFlightRef.current === 0) setState('idle');
            return;
          }

          inFlightRef.current++;
          if (!activeRef.current) setState('transcribing');
          const blob = new Blob(chunks, { type: actualMime });
          void blobToBase64(blob)
            .then((audioBase64) =>
              api.post<{ ok: boolean; text: string }>('/api/assistant/transcribe', {
                audioBase64,
                mimeType: actualMime,
                lang: optsRef.current.voiceLang ?? language(),
                ...(optsRef.current.fen ? { fen: optsRef.current.fen } : {}),
              }),
            )
            .then((res) => {
              const txt = (res.text ?? '').trim();
              if (txt) {
                lastActivityAt = Date.now();
                handleRecognizedText(txt);
              }
            })
            .catch((err) => {
              optsRef.current.onError((err as Error).message);
              if (/HTTP 429/i.test((err as Error).message)) stopSession();
            })
            .finally(() => {
              inFlightRef.current = Math.max(0, inFlightRef.current - 1);
              if (!activeRef.current) setState(inFlightRef.current > 0 ? 'transcribing' : 'idle');
            });
        };

        rec.start(250);
        setState('listening');
      };

      (stream as unknown as { __flushAndStop?: () => void }).__flushAndStop = () => {
        const rec = recorderRef.current;
        activeRef.current = false;
        if (vadTimerRef.current) {
          clearInterval(vadTimerRef.current);
          vadTimerRef.current = null;
        }
        if (rec && rec.state === 'recording' && speechDetected && speechMsAccum >= MIN_SPEECH_DURATION_MS) {
          manualFlushRequested = true;
          discardNextStop = false;
          try {
            rec.stop();
          } catch {
            // ignore
          }
          if (audioCtxRef.current) {
            void audioCtxRef.current.close().catch(() => {});
            audioCtxRef.current = null;
          }
          if (streamRef.current) {
            for (const t of streamRef.current.getTracks()) {
              try {
                t.stop();
              } catch {
                // ignore
              }
            }
            streamRef.current = null;
          }
          setState('transcribing');
          setSeconds(0);
        } else {
          stopSession();
        }
      };

      beginSegment();
      const sessionStart = Date.now();

      vadTimerRef.current = setInterval(() => {
        if (!activeRef.current) return;
        const now = Date.now();
        setSeconds(Math.floor((now - sessionStart) / 1000));

        let rms = 0;
        if (analyser && samples) {
          analyser.getFloatTimeDomainData(samples);
          let sum = 0;
          for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
          rms = Math.sqrt(sum / samples.length);
        }

        const threshold = Math.max(0.022, Math.min(0.075, noiseFloor * 2.5));
        if (rms >= threshold) {
          speechMsAccum += 80;
          if (!speechDetected && speechMsAccum >= 160) {
            speechDetected = true;
            speechStartedAt = now;
            setState('speaking');
          }
          lastSpeechAt = now;
          lastActivityAt = now;
        } else if (!speechDetected) {
          noiseFloor = noiseFloor * 0.92 + Math.min(rms, 0.03) * 0.08;
        }

        const rec = recorderRef.current;
        if (!rec || rec.state !== 'recording') return;

        if (speechDetected && (now - lastSpeechAt >= SILENCE_FLUSH_MS || now - speechStartedAt >= MAX_UTTERANCE_MS)) {
          discardNextStop = false;
          try {
            rec.stop();
          } catch {
            // ignore
          }
          return;
        }

        if (!speechDetected && now - segmentStartedAt >= SILENT_ROLL_MS) {
          if (now - lastActivityAt >= IDLE_SHUTOFF_MS) {
            stopSession(L('Το μικρόφωνο έκλεισε λόγω αδράνειας.', 'Microphone stopped due to inactivity.'));
            return;
          }
          discardNextStop = true;
          try {
            rec.stop();
          } catch {
            // ignore
          }
          return;
        }

        if (!speechDetected && now - lastActivityAt >= IDLE_SHUTOFF_MS) {
          stopSession(L('Το μικρόφωνο έκλεισε λόγω αδράνειας.', 'Microphone stopped due to inactivity.'));
        }
      }, 80);
    } catch (err) {
      cleanupHardware();
      activeRef.current = false;
      setState('idle');
      const name = (err as { name?: string })?.name ?? '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        onError(L('Δεν δόθηκε άδεια χρήσης μικροφώνου.', 'Microphone permission was denied.'));
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        onError(L('Δεν βρέθηκε μικρόφωνο στη συσκευή.', 'No microphone device was found.'));
      } else {
        onError((err as Error).message || L('Αποτυχία έναρξης μικροφώνου.', 'Could not start microphone.'));
      }
    }
  }, [cleanupHardware, handleRecognizedText, stopSession]);

  const start = useCallback(async () => {
    if (activeRef.current) return;

    // 1. PRIMARY: Zero-quota continuous streaming Browser SpeechRecognition (instant, 0 API calls, never hits 429!)
    const Ctor = getSpeechRecognitionCtor();
    if (Ctor) {
      const bumpIdle = () => {
        if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
        idleTimerRef.current = setTimeout(() => {
          if (activeRef.current) {
            stopSession(L('Το μικρόφωνο έκλεισε λόγω αδράνειας.', 'Microphone stopped due to inactivity.'));
          }
        }, IDLE_SHUTOFF_MS);
      };

      try {
        activeRef.current = true;
        const sr = new Ctor();
        speechRef.current = sr;
        const langCode = optsRef.current.voiceLang ?? language();
        sr.lang = SPEECH_LOCALE[langCode] ?? 'en-US';
        sr.continuous = true;
        sr.interimResults = true;
        sr.maxAlternatives = 1;
        const startedAt = Date.now();

        sr.onresult = (ev) => {
          if (!activeRef.current) return;
          bumpIdle();
          const finals: string[] = [];
          const interims: string[] = [];
          for (let i = ev.resultIndex ?? 0; i < ev.results.length; i++) {
            const r = ev.results[i];
            const txt = r?.[0]?.transcript ?? '';
            if (!txt) continue;
            if (r.isFinal) finals.push(txt);
            else interims.push(txt);
          }
          const interim = interims.join(' ').trim();
          setInterimText(interim);
          setState(interim ? 'speaking' : 'listening');
          const finalText = finals.join(' ').trim();
          if (finalText) {
            setInterimText('');
            handleRecognizedText(normalizeSpokenChessInPrompt(finalText, optsRef.current.fen));
          }
        };

        sr.onerror = (ev) => {
          if (!activeRef.current) return;
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
            stopSession();
            optsRef.current.onError(L('Δεν δόθηκε άδεια χρήσης μικροφώνου.', 'Microphone permission was denied.'));
          } else if (ev.error === 'network' && optsRef.current.canServerTranscribe && supportsMediaRecorder()) {
            // Seamless automatic fallback to server transcription if Web Speech service is unavailable (e.g. Electron)
            cleanupHardware();
            activeRef.current = false;
            setInterimText('');
            void startServerFallback();
          } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
            optsRef.current.onError(`${L('Σφάλμα φωνής:', 'Voice error:')} ${ev.error}`);
          }
        };

        sr.onend = () => {
          if (activeRef.current && speechRef.current === sr) {
            setInterimText('');
            setState('listening');
            try {
              sr.start();
            } catch {
              stopSession();
            }
          }
        };

        sr.start();
        setState('listening');
        bumpIdle();
        vadTimerRef.current = setInterval(() => {
          if (activeRef.current) setSeconds(Math.floor((Date.now() - startedAt) / 1000));
        }, 300);
        return;
      } catch {
        cleanupHardware();
        activeRef.current = false;
      }
    }

    // 2. FALLBACK: Server-side transcription via MediaRecorder + VAD (Gemini / OpenAI Whisper)
    await startServerFallback();
  }, [cleanupHardware, handleRecognizedText, startServerFallback, stopSession]);

  const stop = useCallback(() => {
    const flush = (streamRef.current as unknown as { __flushAndStop?: () => void } | null)?.__flushAndStop;
    if (flush) {
      flush();
      return;
    }
    stopSession();
  }, [stopSession]);

  const toggle = useCallback(() => {
    if (activeRef.current) stop();
    else void start();
  }, [start, stop]);

  const available = supportsBrowserSpeech() || (opts.canServerTranscribe && supportsMediaRecorder());

  return {
    state,
    seconds,
    interimText,
    active: state === 'listening' || state === 'speaking',
    available,
    start,
    stop,
    cancel: () => stopSession(),
    toggle,
  };
}
