import { describe, expect, it, vi } from 'vitest';
import { Position, START_FEN } from '../../src/core/chess.ts';
import { isVoiceStopCommand, normalizeSpokenChessInPrompt, parseSpokenMoves } from '../../src/core/assistant/voiceChess.ts';
import { tryFastPathBoardMoves } from '../../src/server/assistant/agent.ts';
import { providerSupportsAudioTranscription, transcribeAudioWithProvider } from '../../src/server/assistant/providers.ts';

describe('Phase 4 Voice Control: Multilingual Spoken Chess & Audio Transcription', () => {
  it('parses Greek spoken chess moves (pieces, files, ranks, castling, captures) with board legality verification', () => {
    const r1 = parseSpokenMoves('έψιλον τέσσερα έψιλον πέντε άλογο φ3', START_FEN);
    expect(r1).not.toBeNull();
    expect(r1!.sans).toEqual(['e4', 'e5', 'Nf3']);
    expect(r1!.ucis).toEqual(['e2e4', 'e7e5', 'g1f3']);

    const r2 = parseSpokenMoves('ε4 ε5 ίππος φ3 ίππος γ6 αξιωματικός γ4', START_FEN);
    expect(r2).not.toBeNull();
    expect(r2!.sans).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);

    // STT-capitalized & Greek phonetic English letters ("E4 E5 NF3 NC6 BC4", "τζι 3", "εν εφ 3")
    expect(parseSpokenMoves('E4 E5 NF3 NC6 BC4', START_FEN)?.sans).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    expect(parseSpokenMoves('G3', START_FEN)?.sans).toEqual(['g3']);
    expect(parseSpokenMoves('τζι 3', START_FEN)?.sans).toEqual(['g3']);
    expect(parseSpokenMoves('ε4 ε5 εν φ3', START_FEN)?.sans).toEqual(['e4', 'e5', 'Nf3']);

    // Castling position
    const castleFen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const rCastle = parseSpokenMoves('μικρό ροκέ', castleFen);
    expect(rCastle).not.toBeNull();
    expect(rCastle!.sans).toEqual(['O-O']);
  });

  it('parses English and European (German, French, Spanish, Russian) spoken chess moves cleanly', () => {
    const rEn = parseSpokenMoves('e four e five knight f3 knight c6 bishop c4', START_FEN);
    expect(rEn).not.toBeNull();
    expect(rEn!.sans).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);

    // Capture in Sicilian
    const sic = Position.fromFen(START_FEN);
    for (const san of ['e4', 'c5', 'Nf3', 'd6', 'd4']) sic.makeMove(sic.parseSan(san)!);
    const rCap = parseSpokenMoves('c takes d4 knight takes d4', sic.fen());
    expect(rCap).not.toBeNull();
    expect(rCap!.sans).toEqual(['cxd4', 'Nxd4']);

    // Multilingual piece names after 1. e4 e5
    const afterE5 = Position.fromFen(START_FEN);
    afterE5.makeMove(afterE5.parseSan('e4')!);
    afterE5.makeMove(afterE5.parseSan('e5')!);
    expect(parseSpokenMoves('Springer f3', afterE5.fen())?.sans).toEqual(['Nf3']);
    expect(parseSpokenMoves('cavalier f3', afterE5.fen())?.sans).toEqual(['Nf3']);
    expect(parseSpokenMoves('caballo f3', afterE5.fen())?.sans).toEqual(['Nf3']);
    expect(parseSpokenMoves('конь f3', afterE5.fen())?.sans).toEqual(['Nf3']);
  });

  it('normalizes inline spoken chess phrases inside longer prompts without misclassifying them as bare moves', () => {
    const prompt = 'παίξε άλογο φ3 και βάλε πράσινο βελάκι στο ε5';
    expect(parseSpokenMoves(prompt, START_FEN)).toBeNull();
    const afterE5 = Position.fromFen(START_FEN);
    afterE5.makeMove(afterE5.parseSan('e4')!);
    afterE5.makeMove(afterE5.parseSan('e5')!);
    expect(normalizeSpokenChessInPrompt(prompt, afterE5.fen())).toBe('παίξε Nf3 και βάλε πράσινο βελάκι στο e5');

    // Questions must NEVER hijack fast-path
    expect(parseSpokenMoves('ε4;', START_FEN)).toBeNull();
    expect(tryFastPathBoardMoves('ε4 ε5 άλογο φ3', { fen: START_FEN }, 'el')?.reply.uiActions).toEqual([
      { kind: 'play_moves', ucis: ['e2e4', 'e7e5', 'g1f3'] },
    ]);
  });

  it('transcribeAudioWithProvider supports Gemini native inlineData and OpenAI Whisper with strict validation', async () => {
    expect(providerSupportsAudioTranscription('gemini')).toBe(true);
    expect(providerSupportsAudioTranscription('openai')).toBe(true);
    expect(providerSupportsAudioTranscription('ollama')).toBe(false);

    const fakeAudio = Buffer.from('0'.repeat(256)).toString('base64');
    const origFetch = globalThis.fetch;

    // 1. Gemini native audio path (MUST include /v1beta/models/...:generateContent even when baseUrl omits /v1beta!)
    globalThis.fetch = vi.fn(async (url, init) => {
      expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { contents: Array<{ parts: Array<Record<string, unknown>> }> };
      expect(parsed.contents[0].parts[1]).toEqual({ inlineData: { mimeType: 'audio/webm', data: fakeAudio } });
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'e4 e5 Nf3' }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    try {
      const gRes = await transcribeAudioWithProvider({
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        baseUrl: 'https://generativelanguage.googleapis.com',
        apiKey: 'AIzaTestSecret123456',
        audioBase64: fakeAudio,
        mimeType: 'audio/webm;codecs=opus',
      });
      expect(gRes).toEqual({ text: 'e4 e5 Nf3', engine: 'gemini' });

      // 2. OpenAI Whisper multipart FormData path
      globalThis.fetch = vi.fn(async (url, init) => {
        expect(String(url)).toContain('/audio/transcriptions');
        expect(init?.body).toBeInstanceOf(FormData);
        return new Response(JSON.stringify({ text: 'Άνοιξε το Stockfish' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as unknown as typeof fetch;

      const oRes = await transcribeAudioWithProvider({
        provider: 'openai',
        model: 'gpt-4.1-mini',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-test-1234567890',
        audioBase64: fakeAudio,
        mimeType: 'audio/webm',
        langHint: 'el',
      });
      expect(oRes).toEqual({ text: 'Άνοιξε το Stockfish', engine: 'whisper' });

      // 3. Reject empty audio
      await expect(
        transcribeAudioWithProvider({
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          baseUrl: 'https://generativelanguage.googleapis.com',
          apiKey: 'AIzaTestSecret123456',
          audioBase64: '',
          mimeType: 'audio/webm',
        }),
      ).rejects.toThrow();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('isVoiceStopCommand detects Greek and English stop-listening commands without false positives', () => {
    expect(isVoiceStopCommand('κλείσε το record')).toBe(true);
    expect(isVoiceStopCommand('Κλείσε το μικρόφωνο.')).toBe(true);
    expect(isVoiceStopCommand('σταμάτα την εγγραφή')).toBe(true);
    expect(isVoiceStopCommand('stop recording')).toBe(true);
    expect(isVoiceStopCommand('Stop listening please')).toBe(true);
    expect(isVoiceStopCommand('turn off mic')).toBe(true);

    expect(isVoiceStopCommand('e4 e5 Nf3')).toBe(false);
    expect(isVoiceStopCommand('βάλε σχόλιο κλείσε το κέντρο')).toBe(false);
    expect(isVoiceStopCommand('stop the opponent from castling')).toBe(false);
  });
});
