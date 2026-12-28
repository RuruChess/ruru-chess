/**
 * Dynamic Tool Router for Ruru Assistant (Phase 3).
 * Keeps every LLM turn focused (~10-16 tools instead of all 28+ schemas), reducing input token usage
 * and improving tool-selection accuracy on fast/small models (Gemini Flash-Lite, local Ollama).
 */
import type { RegisteredTool } from './registry.ts';

/** Always-available core board control, inspection, and app navigation tools. */
const CORE_BOARD_TOOLS = [
  'get_current_position',
  'board_play_moves',
  'board_navigate',
  'board_annotate',
  'board_draw_shapes',
  'board_edit_game',
  'board_controls',
  'open_app_section',
] as const;

const ENGINE_TOOLS = [
  'verify_with_stockfish',
  'ask_leela_analysis',
  'ask_maia_prediction',
  'get_position_facts',
  'lookup_opening',
  'compare_moves_deep',
  'audit_game_report',
] as const;

const DB_TOOLS = [
  'list_databases',
  'list_books',
  'open_book_study',
  'search_games',
  'open_game_from_db',
  'query_opening_tree',
  'get_player_stats',
  'sync_my_games',
  'save_active_game',
  'create_database',
  'rename_database',
  'delete_database_or_games',
  'translate_database_comments',
  'analyze_last_game_blunder',
  'find_repertoire_deviations',
  'scout_opponent_weaknesses',
  'build_mistake_puzzle_deck',
] as const;

const REPERTOIRE_ENDGAME_TOOLS = [
  'lookup_opening',
  'find_gm_specialists',
  'build_repertoire_preview',
  'save_repertoire_to_db',
  'analyze_my_endgames',
  'open_endgame_drill',
  'find_repertoire_deviations',
  'build_mistake_puzzle_deck',
] as const;

const OTB_PREP_TOOLS = [
  'search_otb_tournaments',
  'plan_otb_trip',
  'start_opponent_prep',
  'scout_opponent_weaknesses',
] as const;

const TRAINING_PLAY_TOOLS = [
  'list_books',
  'open_book_study',
  'start_training_session',
  'start_bot_game',
  'start_shared_analysis',
  'start_wise_owl_quiz',
  'start_night_flight',
  'start_friend_match',
  'list_private_tournaments',
  'create_private_tournament',
] as const;

const WATCH_TOOLS = [
  'list_live_broadcasts',
  'open_live_game',
] as const;

const SETTINGS_TOOLS = ['change_app_settings'] as const;

const RE_ENGINE =
  /\b(stockfish|leela|lc0|maia|human|elo|rating|engine|eval|evaluation|best|plan|plans|idea|ideas|explain|why|mistake|blunder|tactic|candidate|compare|versus|vs\.?|opening|eco|structure|weakness|check|analyze|analyse|analysis|review|diagnostic|audit|acpl|phase|phases|socratic|quiz\s+me|test\s+me|spoil|spoiler|hint)\b|μηχαν|ανθρωπ|ανθρώπ|αξιολογ|καλυτερ|καλύτερ|πλαν|πλάν|ιδε|ιδέ|εξηγ|εξήγ|γιατι|γιατί|λαθ|λάθ|θεσ|θέσ|ανοιγμ|άνοιγμ|δομ|στρατηγ|αναλυσ|ανάλυσ|συγκριν|σύγκριν|διαγνωσ|διάγνωσ|φαση|φάση|φασεις|φάσεις|δοκιμασ|δοκίμασ|χωρις.*λυση|χωρίς.*λύση|τεσταρ|τεστάρ|\bwhat\b.{0,20}\bplay\b|\b(?:show|give|suggest)\b.{0,20}\bmoves?\b|τι\s+να\s+πα[ιί]ξ|δε[ιί]ξ.{0,20}κιν[ηή]σ/i;

const RE_DB =
  /\b(database|databases|db|pgn|pdf|epub|book|books|study|search|find|game|games|tree|stats|statistics|winrate|score|my\s*games|sync|lichess|chess\.?com|save|create|rename|delete|remove|translate|translation|player|blunder|lost\s+game|last\s+game|deviation|deviations|deviate|deviated|compare|scout|scouting|weakness|weaknesses|deck|drills|woodpecker)\b|βασ|βάσ|βιβλι|βιβλί|μελετ|μελέτ|αναζητ|αναζήτ|ψαξ|ψάξ|βρες|παρτιδ|παρτίδ|δεντρ|δέντρ|στατιστικ|συγχρον|αποθηκ|αποθήκ|δημιουργ|φτιαξ.*βασ|φτιάξ.*βάσ|μετονομασ|διαγραφ|σβησ|σβήσ|μεταφρασ|μετάφρασ|παικτ|παίκτ|λαθ.*παρτιδ|λάθ.*παρτίδ|τελευται.*παρτιδ|τελευταί.*παρτίδ|αποκλισ|απόκλισ|ξεφυγ|ξέφυγ|συγκριν|σύγκριν|πακετ.*ασκησ|πακέτ.*ασκήσ|αδυναμ/i;

const RE_REPERTOIRE =
  /\b(repertoire|cozio|sicilian|najdorf|london|french|caro|italian|ruy|spanish|grunfeld|slav|petrov|catalan|gm|grandmaster|specialist|endgame|endgames|drill|drills|deck|woodpecker|weak|tournament|deviation|deviations|deviate|deviated|compare)\b|ρεπερτορ|ρεπερτόρ|χτισ|χτίσ|φτιαξ|φτιάξ|ανοιγμ|άνοιγμ|ειδικ|φιναλ|φινάλ|αδυναμ|αδύναμ|ασκησ.*φιναλ|ασκήσ.*φινάλ|πακετ.*ασκησ|πακέτ.*ασκήσ|τουρνουα|τουρνουά|αποκλισ|απόκλισ|ξεφυγ|ξέφυγ/i;

const RE_OTB_PREP =
  /\b(otb|tournament|tournaments|trip|back-?to-?back|budget|balkans|mediterranean|europe|fide|norm|norms|fee|fees|prize|prizes|classical|rapid|blitz|filter|filters|hotel|accommodation|greece|cyprus|germany|spain|italy|france|serbia|austria|hungary|poland|england|usa|prep|prepare|opponent|scout|scouting|weakness|brochure)\b|τουρνουα|τουρνουά|ταξιδ|ταξίδ|βαλκαν|βαλκάν|μεσογει|μεσόγει|ευρωπ|ευρώπ|νορμ|νόρμ|παραβολ|παράβολ|επαθλ|έπαθλ|κλασικ|ραπιντ|μπλιτς|φιλτρ|φίλτρ|παραμετρ|παραμέτρ|διαμον|ξενοδοχ|δωρεαν|δωρεάν|προσφορ|ευρω|ευρώ|προετοιμασ|αντιπαλ|αντίπαλ|αδυναμ|ελλαδ|ελλάδ|κυπρ|κύπρ|γερμαν|ισπαν|ιταλ|γαλλ|σερβι|αυστρι|ουγγαρ/i;

const RE_TRAINING_PLAY =
  /\b(tactic|tactics|puzzle|puzzles|storm|streak|rush|woodpecker|daily|coordinate|coordinates|trainer|strategy|lesson|lessons|endgame|bot|bots|owl|owls|maia|leela|human\s*play|blindfold|play|match|blitz|rapid|classical|share|shared|room|link|friend|friends|invite|quiz|wise\s*owl|night\s*flight|race|minigame|minigames|pdf|epub|book|study|convert|class|classes|swiss|knockout|round-?robin|tournament|tournaments)\b|τακτικ|ασκησ|ασκήσ|γριφ|γρίφ|συντεταγμεν|συντεταγμέν|προπονησ|προπόνησ|στρατηγικ|μαθημ|μάθημ|φιναλ|φινάλ|μποτ|κουκουβαγι|κουκουβάγι|τυφλ|παιξ|παίξ|παιχνιδ|κοινη|κοινή|δωματι|δωμάτι|φιλ|φίλ|προσκλησ|πρόσκλησ|καλεσ|κάλεσ|κουιζ|κουίζ|σοφη|σοφή|νυχτεριν|πτησ|πτήσ|βιβλι|βιβλί|μελετ|μελέτ|μετατρεψ|μετατρέψ|ταξ|τάξ|τουρνουα|τουρνουά|ελβετικ/i;

const RE_WATCH =
  /\b(watch|live|broadcast|broadcasts|stream|streaming|ongoing|interesting\s+game|gm\s+game|top\s+game|lichess\s+tv)\b|ζωνταν|μεταδοσ|μετάδοσ|παρακολουθ|ενδιαφερ.*παρτιδ|ενδιαφέρ.*παρτίδ/i;

const RE_SETTINGS =
  /\b(theme|dark|light|color|colour|piece|pieces|wood|frame|coordinate|coordinates|dot|dots|highlight|one-?click|notation|figurine|font|size|zoom|animation|instant|speed|clipboard|copy|youtube|twitch|kick|video|language|greek|english|sound|mute|audio|voice|hands-?free|push-?to-?talk|snow|setting|settings|appearance|display|layout|bigger|larger|smaller|hide|show)\b|θεμ|θέμ|σκοτειν|φωτειν|χρωμ|χρώμ|κομματ|κομμάτ|ξυλ|ξύλ|κορνιζ|κορνίζ|συντεταγμ|κουκκιδ|κουκκίδ|παρτιτουρ|παρτιτούρ|γραμματοσειρ|μεγεθ|μέγεθ|ζουμ|κινησ.*ταχυτ|στιγμια|αντιγραφ|βιντεο|βίντεο|γλωσσ|γλώσσ|ελληνικ|αγγλικ|ηχ|ήχ|σιγασ|σίγασ|φων|χιον|χιόν|ρυθμισ|ρυθμίσ|εμφανισ|εμφάνισ|διαταξ|διάταξ|μεγαλ|μικρ|κρυψ|κρύψ|δειξ|δείξ|\bboard\s+(?:\w+\s+)?(?:blue|green|brown|gr[ae]y|slate)\b|\b(?:blue|green|brown|gr[ae]y|slate)\s+board\b|σκακι[εέ]ρα\s+(?:σε\s+)?(?:μπλε|πρ[αά]σιν|καφ[εέ]|γκρι|γαλ[αά]ζι)|(?:μπλε|πρ[αά]σιν\S*|καφ[εέ]|γκρι|γαλ[αά]ζι\S*)\s+σκακι[εέ]ρα/i;

const RE_PURE_BOARD_ONLY =
  /^(?:(?:play|move|go|back|forward|start|end|flip|rotate|undo|redo|clear|arrow|arrows|highlight|comment|annotate|mark|promote|delete\s+variation|open\s+engine|close\s+engine|full\s+analysis)\b|παιξε|παίξε|κινηση|κίνηση|πηγαινε|πήγαινε|πισω|πίσω|μπροστα|μπροστά|αρχη|αρχή|τελος|τέλος|γυρνα|γύρνα|αναποδα|ανάποδα|αναιρεσ|αναίρεσ|βελακ|βελάκ|σημειωσ|σημείωσ|σχολι|σχόλι|βαλε|βάλε)/i;

const RE_ARROWS = /\barrows?\b|βελ[αά]κ|β[εέ]λη|β[εέ]λος/i;
const RE_SQUARE = /\b[a-h][1-8]\b/i;

/** Arrows, ideas or plans without a named square: the assistant picks the moves itself, so it needs the engine. */
export const picksOwnMoves = (message: string): boolean => !RE_SQUARE.test(message) && (RE_ARROWS.test(message) || RE_ENGINE.test(message));

function addGroup(out: Map<string, RegisteredTool>, all: Map<string, RegisteredTool>, names: readonly string[]): void {
  for (const name of names) {
    const t = all.get(name);
    if (t) out.set(name, t);
  }
}

/**
 * Select the minimal high-recall tool subset for a given turn.
 * Always keeps core board/navigation tools; adds domain packs matching the prompt or recent turn context.
 */
export function selectToolsForTurn(
  message: string,
  history: Array<{ role: 'user' | 'assistant'; text: string }>,
  allTools: Map<string, RegisteredTool>,
): RegisteredTool[] {
  const selected = new Map<string, RegisteredTool>();
  addGroup(selected, allTools, CORE_BOARD_TOOLS);

  const recentContext = [
    message,
    ...history.slice(-2).map((h) => h.text.slice(0, 200)),
  ].join('\n');

  const hitEngine = RE_ENGINE.test(recentContext) || picksOwnMoves(message);
  const hitDb = RE_DB.test(recentContext);
  const hitRep = RE_REPERTOIRE.test(recentContext);
  const hitOtb = RE_OTB_PREP.test(recentContext);
  const hitTrainPlay = RE_TRAINING_PLAY.test(recentContext);
  const hitWatch = RE_WATCH.test(recentContext);
  const hitSettings = RE_SETTINGS.test(recentContext);

  if (hitEngine) addGroup(selected, allTools, ENGINE_TOOLS);
  if (hitDb) addGroup(selected, allTools, DB_TOOLS);
  if (hitRep) addGroup(selected, allTools, REPERTOIRE_ENDGAME_TOOLS);
  if (hitOtb) addGroup(selected, allTools, OTB_PREP_TOOLS);
  if (hitTrainPlay) addGroup(selected, allTools, TRAINING_PLAY_TOOLS);
  if (hitWatch) addGroup(selected, allTools, WATCH_TOOLS);
  if (hitSettings) addGroup(selected, allTools, SETTINGS_TOOLS);

  // If it's a pure short board command (e.g. "flip board", "draw green arrow e4 to d5", "go back 2 moves"),
  // keep ONLY core board tools (8 tools total!) unless a domain pack matched.
  const anyDomain = hitEngine || hitDb || hitRep || hitOtb || hitTrainPlay || hitWatch || hitSettings;
  if (!anyDomain && !RE_PURE_BOARD_ONLY.test(message.trim())) {
    // General chess / open-ended coaching fallback: include engines + basic DB read tools
    addGroup(selected, allTools, ENGINE_TOOLS);
    addGroup(selected, allTools, ['list_databases', 'search_games', 'save_active_game']);
  }

  return [...selected.values()];
}
