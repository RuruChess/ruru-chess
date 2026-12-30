/**
 * Shared pure core types, model presets, and strict URL validation for Ruru Assistant (Phase 2).
 * Zero Node/browser dependencies.
 */
import type { PersonalizedEndgameDrill } from '../repertoire/endgames.ts';
import type { RepertoireSide } from '../repertoire/types.ts';

export type AssistantProviderId = 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'ollama' | 'lmstudio' | 'custom';

export interface AssistantProviderPreset {
  id: AssistantProviderId;
  labelEl: string;
  labelEn: string;
  needsKey: boolean;
  needsBaseUrl: boolean;
  defaultBaseUrl: string;
  defaultModel: string;
  models: readonly string[];
  localOnly?: boolean;
}

export const ASSISTANT_PROVIDERS: readonly AssistantProviderPreset[] = [
  {
    id: 'gemini',
    labelEl: 'Google Gemini (Δωρεάν tier / AI Studio)',
    labelEn: 'Google Gemini (Free tier / AI Studio)',
    needsKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-3.5-flash-lite',
    models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
  },
  {
    id: 'openai',
    labelEl: 'OpenAI (ChatGPT API)',
    labelEn: 'OpenAI (ChatGPT API)',
    needsKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    models: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'],
  },
  {
    id: 'anthropic',
    labelEl: 'Anthropic Claude',
    labelEn: 'Anthropic Claude',
    needsKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-5-6',
    models: ['claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-opus-5-6'],
  },
  {
    id: 'openrouter',
    labelEl: 'OpenRouter',
    labelEn: 'OpenRouter',
    needsKey: true,
    needsBaseUrl: false,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-3.5-flash-lite',
    models: ['google/gemini-3.5-flash-lite', 'anthropic/claude-sonnet-5.6', 'openai/gpt-6-luna'],
  },
  {
    id: 'ollama',
    labelEl: 'Ollama (Τοπικό, 100% offline)',
    labelEn: 'Ollama (Local, 100% offline)',
    needsKey: false,
    needsBaseUrl: true,
    defaultBaseUrl: 'http://127.0.0.1:11434',
    defaultModel: 'gemma4:12b',
    models: ['gemma4:12b', 'qwen3:8b', 'gpt-oss:20b'],
    localOnly: true,
  },
  {
    id: 'lmstudio',
    labelEl: 'LM Studio (Τοπικό, 100% offline)',
    labelEn: 'LM Studio (Local, 100% offline)',
    needsKey: false,
    needsBaseUrl: true,
    defaultBaseUrl: 'http://127.0.0.1:1234',
    defaultModel: 'local-model',
    models: ['local-model'],
    localOnly: true,
  },
  {
    id: 'custom',
    labelEl: 'Custom OpenAI-compatible',
    labelEn: 'Custom OpenAI-compatible',
    needsKey: true,
    needsBaseUrl: true,
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    models: [],
  },
];

export function providerPreset(id: AssistantProviderId): AssistantProviderPreset {
  return ASSISTANT_PROVIDERS.find((p) => p.id === id) ?? ASSISTANT_PROVIDERS[0];
}

/**
 * Public configuration returned to the browser.
 * SECURITY: NEVER includes the raw API key (only `hasKey` + `keyLast4`).
 */
export interface AssistantPublicConfig {
  enabled: boolean;
  provider: AssistantProviderId;
  model: string;
  baseUrl: string;
  hasKey: boolean;
  keyLast4: string;
}

/**
 * Validate provider base URL against SSRF / cleartext remote leakage:
 * - `ollama` / `lmstudio`: strictly `http://127.0.0.1` or `http://localhost` ONLY.
 * - `custom`: strictly `https://` OR `http://127.0.0.1` / `http://localhost`.
 * - Fixed cloud providers always return their official HTTPS base URL.
 */
export function validateProviderUrl(provider: AssistantProviderId, rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  const preset = providerPreset(provider);
  if (!preset.needsBaseUrl) {
    return { ok: true, url: preset.defaultBaseUrl };
  }
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: true, url: preset.defaultBaseUrl };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Μη έγκυρο URL διακομιστή.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Δεν επιτρέπονται credentials μέσα στο URL.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
  if (preset.localOnly) {
    if (parsed.protocol !== 'http:' || !isLoopback) {
      return { ok: false, error: 'Για Ollama/LM Studio επιτρέπονται μόνο διευθύνσεις 127.0.0.1 ή localhost.' };
    }
    return { ok: true, url: trimmed };
  }
  // Custom OpenAI-compatible endpoint
  if (parsed.protocol === 'https:') {
    return { ok: true, url: trimmed };
  }
  if (parsed.protocol === 'http:' && isLoopback) {
    return { ok: true, url: trimmed };
  }
  return { ok: false, error: 'Για custom endpoint επιτρέπεται μόνο https:// ή http://127.0.0.1 / localhost.' };
}

export interface ChatBoardContext {
  fen: string;
  pgn?: string;
  ply?: number;
  totalPlies?: number;
  lastMoveSan?: string;
  currentComment?: string;
  currentNags?: number[];
  white?: string;
  black?: string;
  event?: string;
  result?: string;
  orientation?: 'white' | 'black';
  panes?: { engine: boolean; tree: boolean; review: boolean; symbols: boolean };
  sourceDbId?: string;
  sourceGameId?: number;
  eco?: string;
  openingName?: string;
  tabId?: string;
  targetElo?: number;
  /** The colour of the user, when this is the board of a game against a bot and not one for analysis (`result`: it is over). */
  playing?: 'white' | 'black';
}

export type AssistantShapeColor = 'R' | 'G' | 'Y' | 'B';

export type AssistantAppTab =
  | 'library'
  | 'tactics'
  | 'bots'
  | 'tournaments'
  | 'minigames'
  | 'books'
  | 'friend'
  | 'share'
  | 'watch'
  | 'prep'
  | 'otb'
  | 'settings'
  | 'notes'
  | 'new_board';

export type AssistantUiAction =
  | { kind: 'play_moves'; ucis: string[]; asVariation?: boolean }
  | { kind: 'navigate'; target: 'start' | 'end' | 'back' | 'forward' | 'ply'; ply?: number; steps?: number }
  | { kind: 'set_comment'; text: string; mode?: 'replace' | 'append'; before?: boolean }
  | { kind: 'set_nags'; nags: number[]; mode?: 'add' | 'replace' | 'clear' }
  | { kind: 'remove_last'; count: number }
  | { kind: 'draw_shapes'; shapes: Array<{ color: AssistantShapeColor; from: number; to: number }>; clearFirst?: boolean }
  | { kind: 'edit_tree'; op: 'promote' | 'make_mainline' | 'delete_variation' | 'delete_remaining' | 'undo' | 'redo' | 'strip_comments' | 'strip_variations' | 'strip_all' }
  | { kind: 'load_game'; fen?: string; pgn?: string; orientation?: 'white' | 'black'; newTab?: boolean; title?: string }
  | { kind: 'set_headers'; headers: Record<string, string> }
  | {
      kind: 'board_view';
      flip?: boolean;
      orientation?: 'white' | 'black';
      panes?: Partial<Record<'engine' | 'tree' | 'review' | 'symbols', boolean>>;
      layoutMode?: 'full' | 'columns' | 'below' | 'moves' | 'board';
      boardSize?: 'max' | 'large' | 'default' | 'compact';
      pdfPanel?: boolean;
      pdfFile?: { url: string; name: string };
      pdfPage?: number;
      pdfSearch?: string;
      bookView?: boolean;
      videoPanel?: boolean;
      videoUrl?: string;
      uiPatch?: Record<string, unknown>;
      startFullAnalysis?: { preset?: 'fast' | 'normal' | 'deep'; sides?: 'both' | 'white' | 'black' };
    }
  | { kind: 'copy_clipboard'; format: 'fen' | 'pgn' }
  | { kind: 'update_settings'; patch?: Record<string, unknown>; uiPatch?: Record<string, unknown> }
  | { kind: 'open_app_tab'; tab: AssistantAppTab; fen?: string; pgn?: string; engine?: boolean; title?: string; booksView?: 'study' | 'db' }
  | { kind: 'open_db_tab'; dbId: string; title: string; fen?: string; filter?: Record<string, unknown> }
  | { kind: 'open_db_game'; dbId: string; gameId: number; title: string; ply?: number }
  | { kind: 'start_prep'; name: string }
  | { kind: 'sync_my_games' }
  | {
      kind: 'start_training';
      page: 'tactics' | 'openings' | 'endgame' | 'strategy' | 'coordinates';
      mode?: 'rated' | 'review' | 'storm' | 'streak' | 'rush' | 'woodpecker' | 'daily';
      theme?: string;
      difficulty?: 'easier' | 'normal' | 'harder';
      endgameView?: 'course' | 'play' | 'practice';
      blind?: boolean;
    }
  | { kind: 'open_drill'; drill: PersonalizedEndgameDrill }
  | {
      kind: 'start_bot_game';
      botId: string;
      elo?: number;
      color?: 'white' | 'black' | 'random';
      tc?: string;
      fen?: string;
      blindfold?: 'off' | 'empty' | 'none';
    }
  | {
      kind: 'start_shared_analysis';
      fen?: string;
      pgn?: string;
      /** the move of the PGN to open at */
      ply?: number;
      title?: string;
      inviteFriends?: string[];
      quizPuzzles?: number;
      quizLevel?: 'easy' | 'medium' | 'hard';
      quizSeconds?: number;
    }
  | { kind: 'open_book_study'; dbId?: string; gameId?: number; pdf?: boolean; pdfUrl?: string; pdfName?: string; pdfPage?: number; pdfSearch?: string; title: string }
  | {
      kind: 'start_wise_owl_quiz';
      count: number;
      level: 'easy' | 'medium' | 'hard';
      seconds: number;
      inviteFriends?: string[];
      title?: string;
      customQuestion?: { fen: string; text: string; options: string[]; right: string[]; seconds: number };
    }
  | {
      kind: 'start_night_flight';
      mode: 'solo' | 'friends';
      count: number;
      level: 'easy' | 'medium' | 'hard';
      /** owls to fly against in a solo race (1 to 7) */
      bots?: number;
      inviteFriends?: string[];
    }
  | {
      kind: 'start_friend_match';
      tc: string;
      color: 'white' | 'black' | 'random';
      inviteFriends?: string[];
    }
  | {
      kind: 'open_live_game';
      gameId: string;
      roundId?: string;
      title: string;
      orientation?: 'white' | 'black';
      shared?: boolean;
      engine?: boolean;
    }
  | { kind: 'open_watch_round'; roundId: string; query?: string }
  | {
      kind: 'apply_otb_filters';
      filters: Record<string, unknown>;
      selectedId?: string;
      showOngoing?: boolean;
      openFiltersPanel?: boolean;
      resetFirst?: boolean;
    }
  | { kind: 'stop_voice' };

export interface AssistantToolBadge {
  name: string;
  labelEl: string;
  labelEn: string;
  ok: boolean;
  summary?: string;
}

export interface AssistantStepProgress {
  requestId?: string;
  step: number;
  maxSteps: number;
  tool: string;
  labelEl: string;
  labelEn: string;
  status: 'running' | 'ok' | 'error';
  summary?: string;
}

export type ConfirmationActionKind =
  | 'save_repertoire_to_db'
  | 'annotate_repertoire_with_ai'
  | 'open_endgame_drill'
  | 'translate_database_comments'
  | 'save_active_game'
  | 'create_database'
  | 'rename_database'
  | 'delete_database_or_games'
  | 'create_private_tournament'
  | 'mcp_ui_action';

export interface ConfirmationCard {
  id: string;
  kind: ConfirmationActionKind;
  titleEl: string;
  titleEn: string;
  summaryEl: string;
  summaryEn: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'confirmed' | 'cancelled' | 'error';
  resultMessage?: string;
  openedDb?: { id: string; name: string };
}

/** The connection for AI programs on this computer (server: assistant/mcp.ts). */
export interface McpInfo {
  enabled: boolean;
  url: string;
  key: string;
  /** for programs that start a command; null where Ruru has no lasting path */
  command: { command: string; args: string[] } | null;
  /** a change that waits for the user's answer */
  asking: ConfirmationCard | null;
}

export interface AssistantChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  tools?: AssistantToolBadge[];
  confirmations?: ConfirmationCard[];
  uiActions?: AssistantUiAction[];
  verifiedMoves?: Array<{ san: string; uci: string; from: number; to: number }>;
  warning?: string;
  /** The list that the tools gave for this answer. It goes back with the next message, so that "open the third one" can be done */
  found?: string;
}

/** Structured JSON node metadata sent to LLM for AI Coach repertoire annotation (LLM NEVER writes raw PGN!). */
export interface RepertoireAnnotationPromptNode {
  nodeId: string;
  ply: number;
  moveNum: string;
  san: string;
  isOurs: boolean;
  isMainline: boolean;
  isLeaf: boolean;
  nags: number[];
  fenBefore: string;
  fenAfter: string;
  factsSummary: string;
}

export interface AiChapterAnnotationResult {
  chapterIdea?: string;
  notes: Array<{ nodeId: string; comment: string }>;
}

export interface AiAnnotateRepertoireStats {
  chapters: number;
  appliedNotes: number;
  rejectedNotes: number;
  side: RepertoireSide;
}

/** The download of the speech model for spoken moves. */
export interface ModelDownload {
  status: 'downloading' | 'done' | 'error';
  got: number;
  total: number;
  error?: string;
}

/** Can this computer hear spoken moves? */
export interface MoveEarsStatus {
  ready: boolean;
  /** size of the speech model if it is missing */
  missingModelBytes: number;
  /** the Scan Pack, which has the program that runs the model */
  missingRuntime: boolean;
  /** something is stored about this voice */
  learned: boolean;
}
