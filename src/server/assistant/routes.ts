/**
 * HTTP routes for Ruru Assistant (Phase 2).
 * Registered cleanly in `src/server/main.ts` without touching `src/server/api.ts` or tournament routes.
 * SECURITY: Never returns raw API keys in any response; strictly validates provider URLs.
 */
import path from 'node:path';
import type { Situation } from '../../core/assistant/spokenMove.ts';
import type { Lesson } from '../../core/assistant/voiceBoard.ts';
import type { AssistantProviderId, ChatBoardContext } from '../../core/assistant/types.ts';
import { normalizeSpokenChessInPrompt } from '../../core/assistant/voiceChess.ts';
import type { RepertoireBuildResult, RepertoireSide } from '../../core/repertoire/types.ts';
import type { AnalysisManager } from '../analysis.ts';
import { LichessExplorerClient } from '../explorer.ts';
import { HANDLED, type Router } from '../http.ts';
import { HttpError, type Library } from '../library.ts';
import type { TournamentStore } from '../tournaments.ts';
import { HumanMovePredictor } from '../maia2.ts';
import { APP_DIR } from '../paths.ts';
import { lichessToken } from '../watch.ts';
import { APP_LANGS, isAppLang, normalizeLang, type AppLang } from '../../core/lang.ts';
import { getBookReaderToc, translateDatabaseComments } from './bookAi.ts';
import { annotateRepertoireWithAi, buildVerifiedBrief, runAssistantTurn } from './agent.ts';
import { AssistantConfigStore } from './config.ts';
import { registerMcp } from './mcp.ts';
import { readScoresheet } from './scoresheet.ts';
import { MoveEars, wavSamples } from './moveEars.ts';
import {
  listGeminiModels,
  listOllamaModels,
  providerSupportsAudioTranscription,
  testProviderConnection,
  transcribeAudioWithProvider,
} from './providers.ts';
import { analyzePersonalizedEndgamesServer, type AssistantServices } from './registry.ts';
import { registerVoiceModel } from './voiceModel.ts';
import { WhisperManager, type WhisperModelId } from './whisper.ts';

export interface SavedPreviewResult {
  ok: true;
  entry: unknown;
  side: RepertoireSide;
  games: number;
  appliedNotes: number;
  alreadySaved?: boolean;
}

/**
 * Idempotency & concurrency guard for saving a repertoire previewId.
 * Prevents double-click races from creating duplicate databases:
 * - If already saved -> returns the previously saved entry idempotently.
 * - If currently saving -> throws HTTP 409 Conflict.
 */
export class PreviewSaveGuard {
  private readonly inFlight = new Set<string>();
  private readonly saved = new Map<string, SavedPreviewResult>();

  async run(previewId: string, fn: () => Promise<SavedPreviewResult>): Promise<SavedPreviewResult> {
    const existing = this.saved.get(previewId);
    if (existing) return { ...existing, alreadySaved: true };
    if (this.inFlight.has(previewId)) {
      throw new HttpError(409, 'Η αποθήκευση αυτού του ρεπερτορίου βρίσκεται ήδη σε εξέλιξη.');
    }
    this.inFlight.add(previewId);
    try {
      const result = await fn();
      this.saved.set(previewId, result);
      return result;
    } finally {
      this.inFlight.delete(previewId);
    }
  }
}

export function registerAssistant(
  r: Router,
  lib: Library,
  analysis: AnalysisManager,
  tournaments?: TournamentStore,
  human = new HumanMovePredictor(() => lib.settings.engines, analysis),
): { close: () => void; configStore: AssistantConfigStore; listening: (port: number) => void } {
  const configStore = new AssistantConfigStore();
  const explorer = new LichessExplorerClient({ getToken: lichessToken });
  const ears = new MoveEars(path.join(APP_DIR, 'voice-letters.json'), () => analysis.pause());
  const previews = new Map<string, RepertoireBuildResult>();
  const saveGuard = new PreviewSaveGuard();
  const activeChats = new Map<string, AbortController>();
  const activeTranslations = new Map<string, AbortController>();

  const services: AssistantServices = { lib, analysis, explorer, human, previews, ...(tournaments ? { tournaments } : {}) };

  let broadcastConfig = () => {};
  const whisper = new WhisperManager({
    onStatusChange: (status) => {
      r.broadcast('whisperStatus', status);
      broadcastConfig();
    },
  });

  const publicStatus = () => {
    const ready = configStore.isReady();
    const resolved = configStore.getResolved();
    const ws = whisper.getStatus();
    return {
      config: configStore.getPublic(),
      ready,
      canServerTranscribe: ws.ready || (ready && providerSupportsAudioTranscription(resolved.provider)),
      whisperReady: ws.ready,
      whisperModel: ws.activeModel,
    };
  };
  broadcastConfig = () => {
    r.broadcast('assistantConfig', publicStatus());
  };

  // 1. Safe masked config GET (NEVER returns apiKey!)
  r.get('/api/assistant/config', () => publicStatus());

  // 2. Save config / set or delete key (URL-validated)
  r.post('/api/assistant/config', (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updated = configStore.update({
      ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
      ...(typeof body.provider === 'string' ? { provider: body.provider as AssistantProviderId } : {}),
      ...(typeof body.model === 'string' ? { model: body.model } : {}),
      ...(typeof body.baseUrl === 'string' ? { baseUrl: body.baseUrl } : {}),
      ...(typeof body.apiKey === 'string' ? { apiKey: body.apiKey } : {}),
      ...(body.clearKey === true ? { clearKey: true } : {}),
    });
    if (!updated.ok) throw new HttpError(400, updated.error);
    const publicPayload = publicStatus();
    r.broadcast('assistantConfig', publicPayload);
    return publicPayload;
  });

  // 2b. Multilingual Voice Transcription: prefers Local Whisper (offline, 0 API quota), falls back to Gemini / OpenAI
  r.post('/api/assistant/transcribe', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'audio/wav';
    const langHint = typeof body.lang === 'string' ? body.lang : undefined;
    const fen = typeof body.fen === 'string' && body.fen.trim() ? body.fen.trim() : undefined;
    if (!audioBase64) throw new HttpError(400, 'Δεν στάλθηκε ήχος για απομαγνητοφώνηση.');

    if (whisper.isReady() && /wav/i.test(mimeType)) {
      try {
        const res = await whisper.transcribeBase64(audioBase64, langHint, fen);
        const text = res.text ? normalizeSpokenChessInPrompt(res.text, fen) : '';
        return { ok: true, text, rawText: res.rawText, engine: res.engine };
      } catch (err) {
        throw new HttpError(400, (err as Error).message);
      }
    }

    const cfg = configStore.getResolved();
    if (!configStore.isReady() || !providerSupportsAudioTranscription(cfg.provider)) {
      throw new HttpError(400, 'Εγκατέστησε το τοπικό Whisper ή ρύθμισε Gemini / OpenAI στις Ρυθμίσεις Βοηθού AI.');
    }
    try {
      const res = await transcribeAudioWithProvider({
        provider: cfg.provider,
        model: cfg.model,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        audioBase64,
        mimeType,
        langHint,
      });
      const text = res.text ? normalizeSpokenChessInPrompt(res.text, fen) : '';
      return { ok: true, text, rawText: res.text, engine: res.engine };
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });

  // 2c. Local Whisper 1-click installer & model management
  r.get('/api/assistant/whisper/status', () => whisper.getStatus());

  r.post('/api/assistant/whisper/install', (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const model: WhisperModelId = body.model === 'turbo' ? 'turbo' : 'small';
    return whisper.startInstall(model);
  });

  r.post('/api/assistant/whisper/cancel', () => whisper.cancelInstall());

  r.post('/api/assistant/whisper/select', (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const model: WhisperModelId = body.model === 'turbo' ? 'turbo' : 'small';
    try {
      return whisper.selectModel(model);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });

  r.del('/api/assistant/whisper', () => whisper.uninstall());

  // 2d. Spoken moves at the board: only on this computer, no fallback
  const modelDownload = registerVoiceModel(r);
  r.get('/api/assistant/moves', () => ({ ...ears.status(), download: modelDownload() }));

  r.post('/api/assistant/moves/open', async () => {
    await ears.open();
    return ears.status();
  });

  r.post('/api/assistant/moves/hear', async (req) => {
    const b = (req.body ?? {}) as { wav?: string } & Situation;
    if (typeof b.wav !== 'string' || typeof b.fen !== 'string') throw new HttpError(400, 'Μη έγκυρος ήχος');
    const gone = new AbortController();
    req.res.on('close', () => gone.abort());
    try {
      return await ears.hear(wavSamples(Buffer.from(b.wav, 'base64')), b, gone.signal);
    } catch (err) {
      if (gone.signal.aborted) return HANDLED;
      throw err;
    }
  });

  r.post('/api/assistant/moves/learn', (req) => {
    const b = (req.body ?? {}) as Partial<Lesson>;
    if (!Array.isArray(b.heard) || typeof b.uci !== 'string') throw new HttpError(400, 'Μη έγκυρη κίνηση');
    ears.learn(b as Lesson);
  });

  r.del('/api/assistant/moves/voice', () => ears.forget());

  // 3. Test connection (uses server-stored key or optional unsaved draft key without returning it)
  r.post('/api/assistant/test', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const cur = configStore.getResolved();
    const provider = (typeof body.provider === 'string' ? body.provider : cur.provider) as AssistantProviderId;
    const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : cur.model;
    const baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl : cur.baseUrl;
    const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : configStore.getKeyFor(provider);
    return testProviderConnection({ provider, model, baseUrl, apiKey });
  });

  // 4. Local Ollama model auto-discovery (strictly loopback validated!)
  r.get('/api/assistant/ollama-models', async (req) => {
    const baseUrl = req.query.get('baseUrl') ?? 'http://127.0.0.1:11434';
    return listOllamaModels(baseUrl);
  });

  // 4b. Gemini model auto-discovery (API key stays server-side or POST body only, NEVER in URL!)
  r.get('/api/assistant/gemini-models', async () => {
    return listGeminiModels(configStore.getKeyFor('gemini'));
  });
  r.post('/api/assistant/gemini-models', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const key = typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : configStore.getKeyFor('gemini');
    return listGeminiModels(key);
  });

  // 5. Chat turn (abortable by requestId)
  r.post('/api/assistant/chat', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const message = String(body.message ?? '').trim();
    if (!message) throw new HttpError(400, 'Κενό μήνυμα.');
    const requestId = typeof body.requestId === 'string' && body.requestId ? body.requestId : `chat_${Date.now()}`;
    const uiLang = normalizeLang(body.lang, 'el');
    const lang = uiLang === 'el' ? 'el' : 'en';
    const rawHistory = Array.isArray(body.history) ? body.history : [];
    const history: Array<{ role: 'user' | 'assistant'; text: string; found?: string }> = [];
    for (const h of rawHistory.slice(-12)) {
      if (h && typeof h === 'object') {
        const rec = h as Record<string, unknown>;
        if ((rec.role === 'user' || rec.role === 'assistant') && typeof rec.text === 'string') {
          history.push({ role: rec.role, text: rec.text, ...(typeof rec.found === 'string' ? { found: rec.found } : {}) });
        }
      }
    }
    const board: ChatBoardContext | undefined =
      body.board && typeof body.board === 'object' && typeof (body.board as Record<string, unknown>).fen === 'string'
        ? (body.board as ChatBoardContext)
        : undefined;

    const ac = new AbortController();
    activeChats.set(requestId, ac);
    try {
      return await runAssistantTurn(configStore, services, {
        history,
        message,
        board,
        lang,
        uiLanguage: APP_LANGS.find((l) => l.code === uiLang)!.name,
        signal: ac.signal,
        onProgress: (ev) => r.broadcast('assistantStep', { ...ev, requestId }),
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw new HttpError(499, 'Ακυρώθηκε.');
      throw new HttpError(400, (err as Error).message);
    } finally {
      activeChats.delete(requestId);
    }
  });

  r.post('/api/assistant/chat/:id/cancel', (req) => {
    const ac = activeChats.get(req.params.id);
    if (ac) {
      ac.abort();
      activeChats.delete(req.params.id);
    }
    return { ok: true };
  });

  // 6. Execute an explicitly user-confirmed action card
  const confirm = async (kind: string, payload: Record<string, unknown>, lang: 'el' | 'en') => {
    if (kind === 'save_repertoire_to_db') {
      const previewId = String(payload.previewId ?? '');
      const built = previews.get(previewId);
      if (!built) throw new HttpError(404, 'Το προσχέδιο ρεπερτορίου δεν βρέθηκε πλέον.');
      return saveGuard.run(previewId, async () => {
        const name = (typeof payload.name === 'string' && payload.name.trim()) || built.title;
        const withAiComments = Boolean(payload.withAiComments);
        let pgn = built.combinedPgn;
        let appliedNotes = 0;
        if (withAiComments && configStore.isReady()) {
          const commentLang: 'el' | 'en' = payload.lang === 'el' || payload.lang === 'en' ? payload.lang : lang;
          const ann = await annotateRepertoireWithAi(configStore, {
            combinedPgn: pgn,
            openingName: built.title,
            side: built.side,
            elo: built.elo,
            lang: commentLang,
          });
          pgn = ann.combinedPgn;
          appliedNotes = ann.appliedNotes;
        }
        if (!lib.addPgn) throw new HttpError(500, 'Δεν είναι έτοιμη η αποθήκευση PGN.');
        const created = lib.create(name);
        const games = lib.addPgn(created.id, pgn);
        const updated = lib.list().find((d) => d.id === created.id) ?? { ...created, games };
        r.broadcast('library', lib.list());
        return { ok: true, entry: updated, side: built.side, games, appliedNotes };
      });
    }

    if (kind === 'open_endgame_drill') {
      return { ok: true, drill: payload };
    }

    if (kind === 'save_active_game') {
      return { ok: true, clientAction: 'save_active_game' };
    }

    if (kind === 'create_database') {
      const name = String(payload.name ?? '').trim();
      if (!name) throw new HttpError(400, 'Λείπει το όνομα της νέας βάσης.');
      const created = lib.create(name);
      let games = 0;
      const pgn = typeof payload.pgn === 'string' && payload.pgn.trim() ? payload.pgn.trim() : '';
      if (pgn) {
        if (!lib.addPgn) throw new HttpError(500, 'Δεν είναι έτοιμη η αποθήκευση PGN.');
        games = lib.addPgn(created.id, pgn);
      }
      const updated = lib.list().find((d) => d.id === created.id) ?? { ...created, games };
      r.broadcast('library', lib.list());
      return { ok: true, entry: updated, games };
    }

    if (kind === 'rename_database') {
      const dbId = String(payload.dbId ?? '').trim();
      const newName = String(payload.newName ?? '').trim();
      if (!dbId || !newName) throw new HttpError(400, 'Λείπει η βάση ή το νέο όνομα.');
      const renamed = lib.rename(dbId, newName);
      const updated = lib.list().find((d) => d.id === renamed.id) ?? renamed;
      r.broadcast('library', lib.list());
      return { ok: true, entry: updated };
    }

    if (kind === 'delete_database_or_games') {
      const dbId = String(payload.dbId ?? '').trim();
      if (!dbId) throw new HttpError(400, 'Λείπει το αναγνωριστικό βάσης.');
      const entry = lib.find(dbId);
      if (payload.deleteDatabase === true) {
        lib.remove(dbId, true);
        r.broadcast('library', lib.list());
        return { ok: true, deletedDatabase: true, dbId, dbName: entry.name };
      }
      const gameIds = Array.isArray(payload.gameIds)
        ? payload.gameIds.map((x) => Math.round(Number(x))).filter((n) => Number.isInteger(n) && n > 0)
        : [];
      if (!gameIds.length) throw new HttpError(400, 'Δεν επιλέχθηκαν παρτίδες για διαγραφή.');
      const removed = lib.eraseGames!(dbId, gameIds);
      r.broadcast('library', lib.list());
      return { ok: true, deletedDatabase: false, dbId, dbName: entry.name, removed };
    }

    if (kind === 'create_private_tournament') {
      if (!tournaments) throw new HttpError(500, 'Δεν είναι έτοιμη η αποθήκευση τουρνουά.');
      const name = String(payload.name ?? '').trim();
      const format = String(payload.format ?? 'swiss').trim();
      const players = Array.isArray(payload.players)
        ? payload.players.map((p) => ({ name: String(p ?? '').trim() })).filter((p) => p.name.length > 0)
        : [];
      const rounds = Number.isFinite(Number(payload.rounds)) ? Math.max(1, Math.round(Number(payload.rounds))) : 5;
      const minutes = Number.isFinite(Number(payload.minutes)) ? Math.max(1, Math.round(Number(payload.minutes))) : 10;
      const increment = Number.isFinite(Number(payload.increment)) ? Math.max(0, Math.round(Number(payload.increment))) : 5;
      const created = tournaments.create({
        name,
        format,
        players,
        clock: { minutes, increment },
        settings: format === 'swiss' ? { rounds } : {},
      });
      if (!created.ok) throw new HttpError(400, created.code);
      return { ok: true, tournamentId: created.doc.id, name: created.doc.state.name };
    }

    if (kind === 'translate_database_comments') {
      const dbId = String(payload.dbId ?? '').trim();
      const rawLang = String(payload.targetLang ?? lang).trim().toLowerCase();
      if (!dbId || !isAppLang(rawLang)) throw new HttpError(400, 'Μη έγκυρη βάση ή γλώσσα μετάφρασης.');
      if (activeTranslations.has(dbId)) throw new HttpError(409, 'Η μετάφραση αυτής της βάσης τρέχει ήδη.');
      const ac = new AbortController();
      activeTranslations.set(dbId, ac);
      try {
        const res = await translateDatabaseComments(configStore, lib, {
          dbId,
          targetLang: rawLang,
          signal: ac.signal,
          onProgress: (done, total) => r.broadcast('bookTranslate', { dbId, targetLang: rawLang, done, total, running: true }),
        });
        r.broadcast('bookTranslate', { dbId, targetLang: rawLang, done: 1, total: 1, running: false });
        r.broadcast('library', lib.list());
        return { ok: true, ...res };
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw new HttpError(499, 'Ακυρώθηκε.');
        throw new HttpError(400, (err as Error).message);
      } finally {
        activeTranslations.delete(dbId);
      }
    }

    throw new HttpError(400, 'Άγνωστη ενέργεια επιβεβαίωσης.');
  };
  r.post('/api/assistant/confirm', (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const payload = (body.payload && typeof body.payload === 'object' ? body.payload : {}) as Record<string, unknown>;
    return confirm(String(body.kind ?? ''), payload, body.lang === 'en' ? 'en' : 'el');
  });
  const { listening } = registerMcp(r, services, (kind, payload) => confirm(kind, payload, 'en'));

  // 7. 100% Offline / No-Key Verified Brief generator
  r.post('/api/assistant/brief', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fen = typeof body.fen === 'string' ? body.fen : undefined;
    const openingName = typeof body.openingName === 'string' ? body.openingName : undefined;
    const eco = typeof body.eco === 'string' ? body.eco : undefined;
    const elo = typeof body.elo === 'number' && Number.isFinite(body.elo) ? body.elo : undefined;
    const lang: 'el' | 'en' = body.lang === 'en' ? 'en' : 'el';
    return buildVerifiedBrief(services, { fen, openingName, eco, elo, lang });
  });

  // 8. Structured JSON AI Coach annotation over an already-built clean Phase 1 repertoire PGN
  r.post('/api/assistant/annotate-repertoire', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const combinedPgn = String(body.pgn ?? '').trim();
    if (!combinedPgn) throw new HttpError(400, 'Δεν δόθηκε PGN ρεπερτορίου.');
    const openingName = String(body.openingName ?? 'Repertoire').trim() || 'Repertoire';
    const side: RepertoireSide = body.side === 'black' ? 'black' : 'white';
    const elo = typeof body.elo === 'number' && Number.isFinite(body.elo) ? body.elo : 1600;
    const lang: 'el' | 'en' = body.lang === 'en' ? 'en' : 'el';
    try {
      return await annotateRepertoireWithAi(configStore, { combinedPgn, openingName, side, elo, lang });
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });

  // 9. Personalized Endgames analysis from "My Games" (2-stage Stockfish accuracy gate)
  r.post('/api/assistant/endgames', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const dbId = typeof body.dbId === 'string' && body.dbId.trim() ? body.dbId.trim() : undefined;
    const playerName = typeof body.playerName === 'string' && body.playerName.trim() ? body.playerName.trim() : undefined;
    const maxGames = typeof body.maxGames === 'number' && Number.isFinite(body.maxGames) ? body.maxGames : 180;
    const maxDrills = typeof body.maxDrills === 'number' && Number.isFinite(body.maxDrills) ? body.maxDrills : 8;
    return analyzePersonalizedEndgamesServer(services, { dbId, playerName, maxGames, maxDrills });
  });

  // 10. Interactive eBook Reader Table of Contents (BookOrder / BookChapter / BookKind)
  r.get('/api/assistant/book-toc/:id', (req) => {
    try {
      return getBookReaderToc(lib, req.params.id);
    } catch (err) {
      throw new HttpError(404, (err as Error).message);
    }
  });

  // The photo of a scoresheet: what is written in each box (core/scoresheet.ts makes the game out of it)
  r.post('/api/assistant/scoresheet', async (req) => {
    const pictures = ((req.body ?? {}) as { pictures?: unknown }).pictures;
    const images = (Array.isArray(pictures) ? pictures : []).slice(0, 4).flatMap((p) => {
      const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(p));
      return m ? [{ mimeType: m[1], dataBase64: m[2] }] : [];
    });
    if (!images.length) throw new HttpError(400, 'Δεν στάλθηκε φωτογραφία.');
    if (!configStore.isReady()) throw new HttpError(400, 'Ο Ruru Assistant δεν έχει ρυθμιστεί στις Ρυθμίσεις.');
    return readScoresheet(configStore, images);
  });

  // 11. Translate comments & chapter titles in an existing database/book (Tree-Integrity Guarded)
  r.post('/api/assistant/translate-db', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const dbId = String(body.dbId ?? '').trim();
    const rawLang = String(body.targetLang ?? '').trim().toLowerCase();
    if (!dbId || !isAppLang(rawLang)) throw new HttpError(400, 'Μη έγκυρη βάση ή γλώσσα μετάφρασης.');
    if (activeTranslations.has(dbId)) throw new HttpError(409, 'Η μετάφραση αυτής της βάσης τρέχει ήδη.');
    const ac = new AbortController();
    activeTranslations.set(dbId, ac);
    try {
      const res = await translateDatabaseComments(configStore, lib, {
        dbId,
        targetLang: rawLang as AppLang,
        signal: ac.signal,
        onProgress: (done, total) => r.broadcast('bookTranslate', { dbId, targetLang: rawLang, done, total, running: true }),
      });
      r.broadcast('bookTranslate', { dbId, targetLang: rawLang, done: 1, total: 1, running: false });
      r.broadcast('library', lib.list());
      return { ok: true, ...res };
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw new HttpError(499, 'Ακυρώθηκε.');
      throw new HttpError(400, (err as Error).message);
    } finally {
      activeTranslations.delete(dbId);
    }
  });

  r.post('/api/assistant/translate-db/:id/cancel', (req) => {
    const ac = activeTranslations.get(req.params.id);
    if (ac) {
      ac.abort();
      activeTranslations.delete(req.params.id);
    }
    return { ok: true };
  });

  return {
    configStore,
    listening,
    close: () => {
      for (const ac of activeChats.values()) ac.abort();
      activeChats.clear();
      for (const ac of activeTranslations.values()) ac.abort();
      activeTranslations.clear();
      whisper.close();
      ears.close();
      human.close();
      explorer.flush();
    },
  };
}
