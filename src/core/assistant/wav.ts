/**
 * Pure TypeScript 16kHz 16-bit mono PCM WAV encoder (zero dependencies, browser & Node compatible).
 * Produces standard RIFF/WAVE files accepted natively by `whisper.cpp` (`whisper-server`) and OpenAI/Groq Whisper
 * without requiring `ffmpeg` on the user's machine.
 */

export const WHISPER_SAMPLE_RATE = 16_000;

/**
 * Downsample arbitrary Float32 PCM chunks (typically 44.1kHz or 48kHz from Web Audio) to 16kHz mono Int16 WAV.
 * Uses linear interpolation and writes an exact 44-byte RIFF/WAVE header.
 */
export function encodePcm16kWav(chunks: readonly Float32Array[], inputSampleRate: number): Uint8Array {
  let totalIn = 0;
  for (const c of chunks) totalIn += c.length;
  if (totalIn === 0 || !Number.isFinite(inputSampleRate) || inputSampleRate <= 0) {
    return buildWavHeaderAndSamples(new Int16Array(0), WHISPER_SAMPLE_RATE);
  }

  const merged = new Float32Array(totalIn);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const ratio = inputSampleRate / WHISPER_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(totalIn / ratio));
  const pcm = new Int16Array(outLen);

  for (let i = 0; i < outLen; i++) {
    const srcIdx = i * ratio;
    const lo = Math.floor(srcIdx);
    const hi = Math.min(totalIn - 1, lo + 1);
    const frac = srcIdx - lo;
    const sample = merged[lo] + (merged[hi] - merged[lo]) * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    pcm[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }

  return buildWavHeaderAndSamples(pcm, WHISPER_SAMPLE_RATE);
}

function buildWavHeaderAndSamples(pcm: Int16Array, sampleRate: number): Uint8Array {
  const dataBytes = pcm.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);

  // RIFF chunk descriptor
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, 'WAVE');

  // fmt sub-chunk (PCM = 1, mono = 1, 16-bit)
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);

  // data sub-chunk
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  let pos = 44;
  for (let i = 0; i < pcm.length; i++, pos += 2) {
    view.setInt16(pos, pcm[i], true);
  }
  return new Uint8Array(buf);
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/** Stack-safe Uint8Array -> base64 encoder (works identically in browser & Node). */
export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + step));
    bin += String.fromCharCode(...slice);
  }
  return btoa(bin);
}
