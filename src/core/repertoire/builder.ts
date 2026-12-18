/**
 * Elo-Scaled 6-Signal Repertoire Builder (pure core module).
 * All 6 signals (Explorer, Maia-2/Maia-1, GM Specialists, Leela WDL/Sharpness, Stockfish MultiPV,
 * and Board Facts) work silently under the hood to choose maximum-accuracy lines and Elo-calibrated
 * branching. Output PGN comments follow modern opening-trainer pedagogy:
 * - Sparse annotations: routine moves stay clean so lines read effortlessly.
 * - Board-dialogue notes: explain what the opponent just threatened/conceded and the exact job of our reply.
 * - Concrete blueprint & middlegame bridge: verifiable piece routes, pawn breaks, and open-file goals.
 * - Zero raw percentages, zero engine dumps, zero personal/player names inside the PGN.
 */
import { BISHOP, BLACK, F_CAPTURE, F_CASTLE, KNIGHT, PAWN, Position, QUEEN, ROOK, START_FEN, WHITE, moveFrom, moveTo, squareName } from '../chess.ts';
import { Game, type GameNode, type Shape } from '../game.ts';
import { writeGame } from '../pgn.ts';
import { extractPositionFacts, extractPvPlan } from './facts.ts';
import { combineOpponentDistribution, evalNagFromWhiteCp, scoreCandidateMoves, type OpponentReply } from './scoring.ts';
import { specialistMoveBonus } from './specialists.ts';
import {
  presetForElo,
  type RepertoireBuildRequest,
  type RepertoireBuildResult,
  type RepertoireChapter,
  type RepertoireSide,
  type RepertoireStyle,
  type ScoredCandidate,
} from './types.ts';

export interface OpeningCatalogEntry {
  eco: string;
  name: string;
  pgn: string;
  movesSan: string[];
  fen: string;
}

/** Parse a PGN-like move sequence ("1. e4 e5 2. Nf3 Nc6 3. Bb5 Nge7") into verified SAN moves + final FEN. */
export function parseOpeningMoves(pgnMoves: string, startFen = START_FEN): { movesSan: string[]; fen: string } {
  const pos = Position.fromFen(startFen);
  const movesSan: string[] = [];
  const tokens = pgnMoves
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  for (const raw of tokens) {
    if (/^\d+\.+$/.test(raw) || raw === '*' || raw === '1-0' || raw === '0-1' || raw === '1/2-1/2') continue;
    const clean = raw.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
    if (!clean) continue;
    const m = pos.parseSan(clean) || pos.parseUci(clean);
    if (!m) break;
    movesSan.push(pos.san(m));
    pos.makeMove(m);
  }
  return { movesSan, fen: pos.fen() };
}

/** Search `openings.tsv` entries by name, ECO code, or SAN prefix (fast substring match). */
export function searchOpeningsTsv(tsv: string, query: string, limit = 15): OpeningCatalogEntry[] {
  const q = query.trim().toLowerCase();
  const lines = tsv.split(/\r?\n/).slice(1);
  const scored: Array<{ rank: number; eco: string; name: string; pgn: string }> = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const [eco, name, pgn] = line.split('\t');
    if (!eco || !name || !pgn) continue;
    if (!q) {
      scored.push({ rank: 2, eco, name, pgn });
      if (scored.length >= limit) break;
      continue;
    }
    const nl = name.toLowerCase();
    const el = eco.toLowerCase();
    const pl = pgn.toLowerCase();
    if (nl === q || el === q) scored.push({ rank: 0, eco, name, pgn });
    else if (nl.includes(q)) scored.push({ rank: nl.startsWith(q) ? 1 : 2, eco, name, pgn });
    else if (el.startsWith(q) || pl.includes(q)) scored.push({ rank: 3, eco, name, pgn });
  }
  scored.sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.name.length - b.name.length));
  const out: OpeningCatalogEntry[] = [];
  for (const item of scored.slice(0, limit)) {
    const parsed = parseOpeningMoves(item.pgn);
    out.push({ eco: item.eco, name: item.name, pgn: item.pgn, movesSan: parsed.movesSan, fen: parsed.fen });
  }
  return out;
}

interface TreeNode {
  fen: string;
  plyFromRoot: number;
  reachProb: number;
  uci?: string;
  san?: string;
  /** whether this move was made by our side */
  isOurs?: boolean;
  chosen?: ScoredCandidate;
  altSan?: string;
  replyMeta?: OpponentReply;
  /** set when this opponent move walked into a concrete disadvantage */
  oppMistake?: 'dubious' | 'mistake';
  children: TreeNode[];
  evalWhiteCp?: number | null;
  sharpness?: number;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    throw err;
  }
}

function styleLabel(style: RepertoireStyle, lang: 'el' | 'en'): string {
  const labels: Record<RepertoireStyle, { el: string; en: string }> = {
    solid: { el: 'Συμπαγές', en: 'Solid' },
    aggressive: { el: 'Επιθετικό', en: 'Aggressive' },
    simple: { el: 'Πρακτικό', en: 'Practical' },
    gm: { el: 'GM', en: 'GM' },
  };
  return labels[style][lang];
}

function dedupeShapes(shapes: Shape[], max = 2): Shape[] {
  const seen = new Set<string>();
  const out: Shape[] = [];
  for (const s of shapes) {
    const k = `${s.color}:${s.from}:${s.to}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/** Deterministic phrase rotation so repeated structural situations stay varied and natural. */
interface CoachVoice {
  pick: (bucket: string, options: readonly string[]) => string;
}

function createVoice(): CoachVoice {
  const counts = new Map<string, number>();
  return {
    pick(bucket: string, options: readonly string[]): string {
      const idx = counts.get(bucket) ?? 0;
      counts.set(bucket, idx + 1);
      return options[idx % options.length];
    },
  };
}

/** Collect up to `limit` verified non-capture SAN moves our side plays along the chapter main line. */
function collectMainlineBlueprint(root: TreeNode, limit = 4): string[] {
  const out: string[] = [];
  let cur: TreeNode | undefined = root;
  while (cur && cur.children.length > 0 && out.length < limit) {
    const next: TreeNode = cur.children[0];
    if (next.isOurs && next.san && !next.san.includes('x')) {
      out.push(next.san);
    }
    cur = next;
  }
  return out;
}

/**
 * Inspect what the opponent's move at `parentFen` actually did on the board (board-dialogue cue).
 * 100% deterministic, verified against Position.
 */
function describeOpponentChoice(
  parentFen: string,
  oppUci: string,
  oppMistake: 'dubious' | 'mistake' | undefined,
  lang: 'el' | 'en',
  voice: CoachVoice,
): string {
  if (oppMistake === 'mistake') {
    return lang === 'el'
      ? voice.pick('oppErr', [
          'Ανακρίβεια που αφήνει εκτεθειμένο στόχο· αξίζει να την εκμεταλλευτούμε αμέσως.',
          'Πρόωρη παραχώρηση από τον αντίπαλο που μας δίνει άμεση πρωτοβουλία.',
        ])
      : voice.pick('oppErrEn', [
          'An inaccuracy that creates an immediate target we can punish.',
          'An early concession that hands us the initiative right away.',
        ]);
  }
  const pos = Position.fromFen(parentFen);
  const m = pos.parseUci(oppUci);
  if (!m) return '';
  const from = moveFrom(m);
  const to = moveTo(m);
  const piece = pos.board[from] & 7;
  const captured = pos.board[to] & 7;
  const toFile = to & 7;
  const toRank = to >> 4;
  const isWhiteMove = pos.turn === WHITE;
  const sideLabelEl = isWhiteMove ? 'Τα λευκά ασφάλισαν' : 'Τα μαύρα ασφάλισαν';
  const sideLabelEn = isWhiteMove ? 'White castles early' : 'Black castles early';

  if (m & F_CASTLE) {
    return lang === 'el'
      ? `${sideLabelEl} τον βασιλιά νωρίς, κρατώντας ευελιξία στο κέντρο.`
      : `${sideLabelEn}, keeping flexibility in the center.`;
  }
  if (piece === BISHOP && captured === KNIGHT) {
    return lang === 'el'
      ? 'Παραχωρεί το ζευγάρι αξιωματικών νωρίς με αντάλλαγμα γρήγορη δομή.'
      : 'Gives up the bishop pair early in exchange for quick structural pressure.';
  }
  if (piece === PAWN && (m & F_CAPTURE)) {
    return lang === 'el'
      ? 'Ξεκαθαρίζει αμέσως την ένταση στο κέντρο και ανοίγει γραμμές.'
      : 'Releases the central tension right away and opens lines.';
  }
  if (piece === PAWN && (toFile === 2 || toFile === 3 || toFile === 4)) {
    const pushTwo = Math.abs(toRank - (from >> 4)) === 2;
    if (toFile === 2 && !pushTwo) {
      const nextCenter = isWhiteMove ? 'd4' : 'd5';
      return lang === 'el'
        ? `Προετοιμάζει ισχυρό κέντρο με ${nextCenter} στην επόμενη κίνηση.`
        : `Prepares a strong central push with ${nextCenter} next.`;
    }
    if ((toFile === 3 || toFile === 4) && pushTwo) {
      return lang === 'el'
        ? `Διεκδικεί αμέσως χώρο στο κέντρο με ${squareName(to)}.`
        : `Challenges the center immediately with ${squareName(to)}.`;
    }
    return lang === 'el'
      ? 'Πιο συγκρατημένη κίνηση πιονιού· μας δίνει χρόνο να ολοκληρώσουμε ομαλά την ανάπτυξη.'
      : 'A restrained pawn move, giving us time to finish development smoothly.';
  }
  if (piece === KNIGHT || piece === BISHOP) {
    return lang === 'el'
      ? voice.pick('oppDev', [
          'Αναπτύσσει φυσικά κομμάτι και αυξάνει την πίεση στο κέντρο.',
          'Φυσική ανάπτυξη κομματιού, απαντάμε με ενεργό δικό μας σχέδιο.',
        ])
      : voice.pick('oppDevEn', [
          'Natural piece development adding pressure to the center.',
          'Solid piece development; we respond with an active setup of our own.',
        ]);
  }
  if (piece === ROOK || piece === QUEEN) {
    return lang === 'el'
      ? 'Ενεργοποιεί βαρύ κομμάτι νωρίς για έλεγχο της κεντρικής στήλης.'
      : 'Activates a heavy piece early to fight for the central file.';
  }
  return lang === 'el'
    ? 'Πλάγια επιλογή χωρίς άμεση απειλή· απαντάμε με κεντρικό έλεγχο.'
    : 'A flank option with no immediate threat; answer by playing in the center.';
}

/**
 * Explain the concrete board job of a key our-side move (verified from Position before & after).
 */
function describeKeyMoveJob(parentFen: string, uci: string, lang: 'el' | 'en'): string {
  const pos = Position.fromFen(parentFen);
  const m = pos.parseUci(uci);
  if (!m) return '';
  const from = moveFrom(m);
  const to = moveTo(m);
  const piece = pos.board[from] & 7;
  const toFile = to & 7;
  const toRank = to >> 4;
  const color = pos.turn;

  // Check if moving a knight off e7/d7/e2/d2 opens the home bishop diagonal
  if (piece === KNIGHT) {
    const homeBishSq = color === BLACK ? 0x75 : 0x05; // f8 or f1
    const blockerSq = color === BLACK ? 0x64 : 0x14; // e7 or e2
    if (from === blockerSq && (pos.board[homeBishSq] & 7) === BISHOP && pos.board[homeBishSq] >> 3 === color) {
      return lang === 'el'
        ? `Απελευθερώνει τον αξιωματικό και τοποθετεί τον ίππο ενεργά στο ${squareName(to)}.`
        : `Clears the bishop diagonal while placing the knight actively on ${squareName(to)}.`;
    }
  }
  // Check if a pawn push hits an enemy bishop/knight with tempo
  if (piece === PAWN && !(m & F_CAPTURE)) {
    const dir = color === WHITE ? 16 : -16;
    for (const df of [-1, 1]) {
      const att = to + dir + df;
      if (att & 0x88) continue;
      const target = pos.board[att];
      if (target && target >> 3 !== color && ((target & 7) === BISHOP || (target & 7) === KNIGHT)) {
        return lang === 'el'
          ? 'Κερδίζει τέμπο πάνω στο αντίπαλο κομμάτι και το αναγκάζει να δείξει τις προθέσεις του.'
          : 'Gains a tempo on the enemy piece and forces it to declare its intentions.';
      }
    }
    if ((toFile === 1 || toFile === 6) && (toRank === 2 || toRank === 5)) {
      const fianchettoSq = toFile === 6 ? (color === WHITE ? 'g2' : 'g7') : color === WHITE ? 'b2' : 'b7';
      return lang === 'el'
        ? `Ετοιμάζει φιανκέτο στο ${fianchettoSq} για μακροπρόθεσμη πίεση στη μεγάλη διαγώνιο.`
        : `Prepares a fianchetto on ${fianchettoSq} to exert long-term pressure on the long diagonal.`;
    }
    if (toFile === 3 || toFile === 4) {
      return lang === 'el'
        ? 'Χτυπάει κατευθείαν το κέντρο πριν παγιωθεί η θέση του αντιπάλου.'
        : 'Strikes directly at the center before the opponent can consolidate.';
    }
  }
  return '';
}

/** Chapter intro comment: board-dialogue reaction to opponent's move + Leela-verified blueprint & arrow. */
function buildChapterIntro(
  parentFen: string,
  reply: TreeNode,
  side: RepertoireSide,
  elo: number,
  lang: 'el' | 'en',
  voice: CoachVoice,
): { comment: string; shapes: Shape[] } {
  const blueprint = collectMainlineBlueprint(reply, elo <= 1200 ? 3 : 4);
  const firstOur = reply.children[0];
  const pvPlan = firstOur?.chosen?.pvUci?.length
    ? extractPvPlan(reply.fen, side, firstOur.chosen.pvUci)
    : null;
  const parts: string[] = [];
  const shapes: Shape[] = [];

  if (reply.uci) {
    const cue = describeOpponentChoice(parentFen, reply.uci, reply.oppMistake, lang, voice);
    if (cue) parts.push(cue);
  }

  // Only cite a pawn break if Leela/Stockfish actually plays it in the continuation (never a static guess!)
  const verifiedBreak = pvPlan?.pawnBreak;
  if (blueprint.length >= 2) {
    const route = blueprint.join(' -> ');
    const breakSuffixEl = verifiedBreak && !blueprint.includes(verifiedBreak.san) ? ` με ιδέα το ${verifiedBreak.san}` : '';
    const breakSuffixEn = verifiedBreak && !blueprint.includes(verifiedBreak.san) ? ` aiming for ${verifiedBreak.san}` : '';
    parts.push(
      lang === 'el'
        ? `Πλάνο: ${route}${breakSuffixEl}.`
        : `Plan: ${route}${breakSuffixEn}.`,
    );
  } else if (pvPlan) {
    parts.push(
      lang === 'el'
        ? `Πλάνο: ${pvPlan.summaryEl}.`
        : `Plan: ${pvPlan.summaryEn}.`,
    );
  }

  // Verified visual arrow: highlight our actual verified first answer (or Leela's verified strategic break)
  if (firstOur?.uci) {
    const p = Position.fromFen(reply.fen);
    const m = p.parseUci(firstOur.uci);
    if (m) shapes.push({ color: 'G', from: moveFrom(m), to: moveTo(m) });
  } else if (pvPlan?.shapes.length) {
    shapes.push(pvPlan.shapes[0]);
  }

  return { comment: parts.join(' ').trim(), shapes: dedupeShapes(shapes, 1) };
}

/**
 * Middlegame bridge note at the end of a main line or tactical punishment.
 * Strictly driven by Leela's actual PV continuation from `node.fen` (with Stockfish PV fallback),
 * so every pawn break, file, and arrow is verified by engine calculation rather than static guesses.
 */
function buildMiddlegameBridge(
  node: TreeNode,
  side: RepertoireSide,
  lang: 'el' | 'en',
  voice: CoachVoice,
): { comment: string; shapes: Shape[] } {
  const c = node.chosen;
  const pvAfterOurMove = c?.pvUci && c.pvUci.length > 1 ? c.pvUci.slice(1) : [];
  const pvPlan = extractPvPlan(node.fen, side, pvAfterOurMove);
  const facts = extractPositionFacts(node.fen, side);
  const ownPair = side === 'white' ? facts.bishopPairWhite && !facts.bishopPairBlack : facts.bishopPairBlack && !facts.bishopPairWhite;
  const shapes: Shape[] = [];

  if (c && c.evalCp !== null && c.evalCp >= 115) {
    if (pvPlan?.shapes.length) shapes.push(pvPlan.shapes[0]);
    const followEl = pvPlan ? ` Επόμενη ιδέα: ${pvPlan.summaryEl}.` : '';
    const followEn = pvPlan ? ` Next idea: ${pvPlan.summaryEn}.` : '';
    return {
      comment:
        lang === 'el'
          ? voice.pick('bridgeWin', [
              `Εκμεταλλευτήκαμε την αδυναμία του αντιπάλου με σαφές πλεονέκτημα.${followEl}`,
              `Η ανακρίβεια τιμωρήθηκε και κρατάμε την πρωτοβουλία.${followEl}`,
            ])
          : voice.pick('bridgeWinEn', [
              `We punished the opponent slip and enter the middlegame clearly better.${followEn}`,
              `The inaccuracy is punished and we keep the initiative.${followEn}`,
            ]),
      shapes,
    };
  }

  // Primary source of truth: what Leela/Stockfish ACTUALLY plays next from this exact position!
  if (pvPlan) {
    if (pvPlan.shapes.length) shapes.push(...pvPlan.shapes);
    const pairTailEl = ownPair && !pvPlan.summaryEl.includes('αξιωματ') ? ' αξιοποιώντας το ζευγάρι αξιωματικών' : '';
    const pairTailEn = ownPair && !pvPlan.summaryEn.includes('bishop') ? ' while leveraging the bishop pair' : '';
    const leadEl =
      c && c.sharpness >= 0.58
        ? 'Δυναμικό μέσον παρτίδας:'
        : voice.pick('bridgeLead', ['Μέσον παρτίδας:', 'Συνέχεια από εδώ:', 'Στόχος στη συνέχεια:']);
    const leadEn =
      c && c.sharpness >= 0.58
        ? 'Dynamic middlegame:'
        : voice.pick('bridgeLeadEn', ['Middlegame bridge:', 'From here:', 'Next phase:']);
    return {
      comment:
        lang === 'el'
          ? `${leadEl} ${pvPlan.summaryEl}${pairTailEl}.`
          : `${leadEn} ${pvPlan.summaryEn}${pairTailEn}.`,
      shapes: dedupeShapes(shapes, 2),
    };
  }

  // Clean fallback only when zero engine PV is available (no Leela & no Stockfish)
  if (ownPair) {
    return {
      comment:
        lang === 'el'
          ? 'Μέσον παρτίδας με το ζευγάρι αξιωματικών και υγιή ανάπτυξη.'
          : 'Middlegame with the bishop pair and smooth development.',
      shapes: [],
    };
  }
  return {
    comment:
      lang === 'el'
        ? voice.pick('bridgeCalm', [
            'Μέσον παρτίδας με υγιή δομή, ασφαλή βασιλιά και ελεύθερο παιχνίδι.',
            'Ισορροπημένη μετάβαση στο μέσον με όλα τα κομμάτια συντονισμένα.',
          ])
        : voice.pick('bridgeCalmEn', [
            'Healthy middlegame structure with a safe king and active pieces.',
            'Balanced transition to the middlegame with harmonious piece coordination.',
          ]),
    shapes: [],
  };
}

/**
 * Sparse, original coaching note for our move:
 * - Routine intermediate moves stay silent.
 * - Real crossroads (signature root answer, only-move, mistake punishment, practical trap, or main-line leaf)
 *   get 1 concise, board-verified sentence.
 */
function annotateOurMove(
  node: TreeNode,
  parentFen: string,
  side: RepertoireSide,
  elo: number,
  style: RepertoireStyle,
  lang: 'el' | 'en',
  isLeaf: boolean,
  isMainline: boolean,
  parentWasMistake: boolean,
  voice: CoachVoice,
): { comment: string; nags: number[]; shapes: Shape[] } {
  const c = node.chosen;
  const nags: number[] = [];
  const shapes: Shape[] = [];
  const parts: string[] = [];

  if (c) {
    // Sparse, meaningful move NAGs
    if (c.isOnlyMove) {
      nags.push(7); // □
    } else if (parentWasMistake) {
      nags.push(1); // !
    } else if (style === 'aggressive' && c.sharpness >= 0.58 && node.plyFromRoot <= 4) {
      nags.push(5); // !?
    } else if (node.plyFromRoot <= 2 && c.safetyCpLoss <= 8) {
      nags.push(1); // ! on signature first answer
    }

    // 1. Only-move tactical alert
    if (c.isOnlyMove) {
      parts.push(
        lang === 'el'
          ? voice.pick('onlyMove', [
              'Μοναδική ακριβής λύση εδώ για να κρατήσουμε την ισορροπία.',
              'Κρίσιμη ακρίβεια: μόνο αυτή η κίνηση απαντάει σωστά στην απειλή.',
            ])
          : voice.pick('onlyMoveEn', [
              'Only accurate resource here to keep the balance.',
              'Critical precision: this is the sole move that meets the threat.',
            ]),
      );
    } else if (parentWasMistake && !isLeaf) {
      parts.push(
        lang === 'el'
          ? 'Άμεση αντίδραση στην αδυναμία που άφησε ο αντίπαλος.'
          : 'Immediate reaction punishing the weakness left behind.',
      );
    } else if (node.plyFromRoot <= 2 && node.uci && !isLeaf) {
      // Explain the concrete board job of our signature first move
      const job = describeKeyMoveJob(parentFen, node.uci, lang);
      if (job) parts.push(job);
    }

    // 2. Practical trap cue (zero percentages)
    if (c.trap) {
      parts.push(
        lang === 'el'
          ? `Πρακτική λεπτομέρεια: αν ο αντίπαλος απαντήσει μηχανικά με ${c.trap.replySan}, πέφτει σε δύσκολη θέση.`
          : `Practical point: if the opponent plays ${c.trap.replySan} automatically, they land in trouble.`,
      );
      const posAfter = Position.fromFen(node.fen);
      const trapMove = posAfter.parseUci(c.trap.replyUci);
      if (trapMove) shapes.push({ color: 'R', from: moveFrom(trapMove), to: moveTo(trapMove) });
    }

    // 3. Solid secondary option near the start of a chapter
    if (node.altSan && !isLeaf && node.plyFromRoot <= 3 && !c.isOnlyMove) {
      parts.push(
        lang === 'el'
          ? voice.pick('alt', [
              `Εναλλακτική επιλογή με παρόμοια αξιοπιστία: ${node.altSan}.`,
              `Αν προτιμάς άλλη κατεύθυνση, το ${node.altSan} στέκεται εξίσου καλά.`,
            ])
          : voice.pick('altEn', [
              `Reliable alternative here: ${node.altSan}.`,
              `If you prefer a different flavor, ${node.altSan} is equally playable.`,
            ]),
      );
    }

    // 4. Aggressive style cue if nothing else was noted near root
    if (!parts.length && !isLeaf && style === 'aggressive' && c.sharpness >= 0.62 && node.plyFromRoot <= 4 && elo >= 1300) {
      parts.push(
        lang === 'el'
          ? 'Ανεβάζει την ένταση και αναγκάζει τον αντίπαλο να λύσει προβλήματα στη σκακιέρα.'
          : 'Raises the tension and forces the opponent to solve problems over the board.',
      );
    }

    // 5. Leaf evaluation NAG + middlegame bridge (main line or punishment only; short sidelines stay clean with NAG)
    if (isLeaf) {
      const whiteCp = c.evalCp !== null ? (side === 'white' ? c.evalCp : -c.evalCp) : node.evalWhiteCp ?? null;
      const evalNag = evalNagFromWhiteCp(whiteCp, c.sharpness);
      if (evalNag) nags.push(evalNag);
      const isPunish = parentWasMistake || (c.evalCp !== null && c.evalCp >= 115);
      if (isMainline || isPunish) {
        const bridge = buildMiddlegameBridge(node, side, lang, voice);
        if (bridge.comment && !parts.length) parts.push(bridge.comment);
        if (bridge.shapes.length) shapes.push(...bridge.shapes);
      }
    }
  } else if (isLeaf && isMainline) {
    const bridge = buildMiddlegameBridge(node, side, lang, voice);
    if (bridge.comment) parts.push(bridge.comment);
    if (bridge.shapes.length) shapes.push(...bridge.shapes);
  }

  return {
    comment: parts.join(' ').trim(),
    nags,
    shapes: dedupeShapes(shapes, 2),
  };
}

/** Remove unanswered opponent-turn leaf nodes so every repertoire line ends cleanly on our move. */
function pruneUnansweredOpponentLeaves(node: TreeNode, isChapterRoot: boolean): void {
  for (const ch of node.children) pruneUnansweredOpponentLeaves(ch, false);
  if (!isChapterRoot) {
    node.children = node.children.filter((ch) => ch.isOurs || ch.children.length > 0);
  }
}

/** Copy a TreeNode subtree into a Game starting at `parent` with sparse, natural coach annotations. */
function populateGameTree(
  game: Game,
  parent: GameNode,
  tree: TreeNode,
  side: RepertoireSide,
  elo: number,
  style: RepertoireStyle,
  lang: 'el' | 'en',
  inMainline: boolean,
  voice: CoachVoice,
  stats: { lines: number; positions: number; maxFullMove: number },
): void {
  if (!tree.children.length) {
    stats.lines++;
    const full = Math.ceil(parent.ply / 2);
    if (full > stats.maxFullMove) stats.maxFullMove = full;
    return;
  }

  for (let i = 0; i < tree.children.length; i++) {
    const child = tree.children[i];
    if (!child.uci) continue;
    const pos = parent.position();
    const m = pos.parseUci(child.uci);
    if (!m) continue;
    const node = game.addMove(parent, m, pos);
    stats.positions++;
    const childMainline = inMainline && i === 0;
    const isLeaf = child.children.length === 0;

    if (child.isOurs) {
      const ann = annotateOurMove(
        child,
        parent.fen,
        side,
        elo,
        style,
        lang,
        isLeaf,
        childMainline,
        tree.oppMistake === 'mistake',
        voice,
      );
      if (ann.comment) node.comment = ann.comment;
      if (ann.nags.length) node.nags.push(...ann.nags);
      if (ann.shapes.length) node.shapes.push(...ann.shapes);
    } else {
      // Opponent moves stay clean unless they are mistakes/dubious moves
      if (child.oppMistake === 'mistake') node.nags.push(2);
      else if (child.oppMistake === 'dubious') node.nags.push(6);
    }

    populateGameTree(game, node, child, side, elo, style, lang, childMainline, voice, stats);
  }
}

/**
 * Main entry point: builds an Elo-scaled, style-aware, verified opening repertoire using all available signals.
 */
export async function buildRepertoire(req: RepertoireBuildRequest): Promise<RepertoireBuildResult> {
  throwIfAborted(req.signal);
  const lang = req.lang ?? 'el';
  const preset = presetForElo(req.elo);
  const extraFullMoves = Math.max(2, Math.min(14, req.maxExtraFullMoves ?? preset.extraFullMoves));
  const maxPlyFromRoot = extraFullMoves * 2;
  const maxPositions = Math.max(6, Math.min(220, req.maxPositions ?? preset.maxPositions));
  const ourColor = req.side === 'white' ? WHITE : BLACK;

  // 1. Resolve opening root position & moves
  let rootMovesSan: string[] = [];
  let rootFen = START_FEN;
  if (req.rootMovesSan && req.rootMovesSan.length) {
    const p = Position.fromFen(START_FEN);
    for (const raw of req.rootMovesSan) {
      const m = p.parseSan(raw) || p.parseUci(raw);
      if (!m) break;
      rootMovesSan.push(p.san(m));
      p.makeMove(m);
    }
    rootFen = p.fen();
  } else if (req.rootFen) {
    rootFen = Position.fromFen(req.rootFen).fen();
  }

  const rootPos = Position.fromFen(rootFen);
  const specialists = req.specialists ?? [];
  const selectedNames = req.selectedSpecialists?.length ? req.selectedSpecialists : specialists.map((s) => s.name);
  const rootSpecBonus = specialistMoveBonus(specialists, selectedNames);

  const signalsUsedSet = new Set<string>(['board-facts']);
  const rootNode: TreeNode = { fen: rootFen, plyFromRoot: 0, reachProb: 1, children: [] };

  // Helper to evaluate one position on our turn and choose the best verified move
  const chooseOurMove = async (node: TreeNode, isRootLevel: boolean): Promise<TreeNode | null> => {
    throwIfAborted(req.signal);
    const pos = Position.fromFen(node.fen);
    if (!pos.legalMoves().length) return null;

    // Optimization: above 1900 Elo when Leela is active, Leela already supplies policy P% intuition
    const needHumanOnOurTurn = Boolean(req.signals.human) && (req.elo <= 1900 || !req.signals.leela);

    const [explorer, human, leela, stockfish, dbTree] = await Promise.all([
      req.signals.explorer ? req.signals.explorer(node.fen, req.elo, req.signal).catch(() => null) : Promise.resolve(null),
      needHumanOnOurTurn ? req.signals.human!(node.fen, req.elo, req.elo, req.signal).catch(() => null) : Promise.resolve(null),
      req.signals.leela ? req.signals.leela(node.fen, req.signal).catch(() => null) : Promise.resolve(null),
      req.signals.stockfish ? req.signals.stockfish(node.fen, 5, req.signal).catch(() => null) : Promise.resolve(null),
      req.signals.refTree ? req.signals.refTree(node.fen, selectedNames, req.signal).catch(() => null) : Promise.resolve(null),
    ]);
    throwIfAborted(req.signal);

    if (explorer && explorer.total > 0) signalsUsedSet.add('lichess-explorer');
    if (human && human.source !== 'none' && human.moves.length > 0) signalsUsedSet.add(human.source);
    if (leela && leela.moves.length > 0) signalsUsedSet.add('leela');
    if (stockfish && stockfish.lines.length > 0) signalsUsedSet.add('stockfish');
    if (dbTree && dbTree.total > 0) signalsUsedSet.add('reference-db');

    const ranked = scoreCandidateMoves({
      fen: node.fen,
      elo: req.elo,
      style: req.style,
      preset,
      explorer,
      human,
      leela,
      stockfish,
      dbTree,
      specialistBonus: isRootLevel ? rootSpecBonus : undefined,
    });
    const best = ranked[0];
    if (!best) return null;

    const alt = ranked[1] && !ranked[1].rejected && best.totalScore - ranked[1].totalScore <= 0.04 ? ranked[1].san : undefined;
    const m = pos.parseUci(best.uci);
    if (!m) return null;
    pos.makeMove(m);
    const nextFen = pos.fen();
    const child: TreeNode = {
      fen: nextFen,
      plyFromRoot: node.plyFromRoot + 1,
      reachProb: node.reachProb,
      uci: best.uci,
      san: best.san,
      isOurs: true,
      chosen: best,
      altSan: alt,
      children: [],
      evalWhiteCp: best.evalCp !== null ? (req.side === 'white' ? best.evalCp : -best.evalCp) : null,
      sharpness: best.sharpness,
    };
    node.children.push(child);
    return child;
  };

  // Helper to expand opponent's replies at an opponent-turn node
  const expandOpponent = async (node: TreeNode, isChapterSplit: boolean): Promise<TreeNode[]> => {
    throwIfAborted(req.signal);
    const pos = Position.fromFen(node.fen);
    if (!pos.legalMoves().length) return [];

    const [explorer, human, dbTree] = await Promise.all([
      req.signals.explorer ? req.signals.explorer(node.fen, req.elo, req.signal).catch(() => null) : Promise.resolve(null),
      req.signals.human ? req.signals.human(node.fen, req.elo, req.elo, req.signal).catch(() => null) : Promise.resolve(null),
      req.signals.refTree ? req.signals.refTree(node.fen, selectedNames, req.signal).catch(() => null) : Promise.resolve(null),
    ]);
    throwIfAborted(req.signal);

    if (explorer && explorer.total > 0) signalsUsedSet.add('lichess-explorer');
    if (human && human.source !== 'none' && human.moves.length > 0) signalsUsedSet.add(human.source);
    if (dbTree && dbTree.total > 0) signalsUsedSet.add('reference-db');

    const replies = combineOpponentDistribution(node.fen, explorer, human, dbTree, preset, { isRoot: isChapterSplit });
    const added: TreeNode[] = [];
    for (const r of replies) {
      const m = pos.parseUci(r.uci);
      if (!m) continue;
      pos.makeMove(m);
      const child: TreeNode = {
        fen: pos.fen(),
        plyFromRoot: node.plyFromRoot + 1,
        reachProb: node.reachProb * r.prob,
        uci: r.uci,
        san: r.san,
        isOurs: false,
        replyMeta: r,
        children: [],
      };
      pos.unmakeMove();
      node.children.push(child);
      added.push(child);
    }
    return added;
  };

  // 2. Best-first reach-probability expansion
  let expandedOurNodes = 0;
  const emitProgress = (stage: 'specialists' | 'building' | 'formatting' | 'done', currentLine?: string) => {
    req.onProgress?.({ done: expandedOurNodes, total: maxPositions, stage, currentLine });
  };
  emitProgress('building', req.openingName);

  // If it's our turn at root, play our root move first so chapters split on opponent's replies
  let chapterParent = rootNode;
  if (rootPos.turn === ourColor) {
    const first = await chooseOurMove(rootNode, true);
    expandedOurNodes++;
    emitProgress('building', first?.san);
    if (first) chapterParent = first;
  }

  // Split chapters on the opponent's major replies from `chapterParent`
  const rootReplies = await expandOpponent(chapterParent, true);

  interface QueueItem {
    node: TreeNode;
    parentOur?: TreeNode;
    linePreview: string;
  }
  const queue: QueueItem[] = rootReplies.map((r) => ({
    node: r,
    parentOur: chapterParent !== rootNode ? chapterParent : undefined,
    linePreview: r.san ?? '',
  }));

  while (queue.length > 0 && expandedOurNodes < maxPositions) {
    throwIfAborted(req.signal);
    queue.sort((a, b) => b.node.reachProb - a.node.reachProb);
    const item = queue.shift()!;
    const cur = item.node;
    if (cur.plyFromRoot >= maxPlyFromRoot) continue;

    // Our turn: pick the best verified move
    const ourChild = await chooseOurMove(cur, cur.plyFromRoot <= 2);
    expandedOurNodes++;
    emitProgress('building', `${item.linePreview} ${ourChild?.san ?? ''}`.trim());
    if (!ourChild) continue;

    // Detect when opponent's reply (`cur`) was a real mistake or dubious move
    const prevOurCp = item.parentOur?.chosen?.evalCp ?? 0;
    const nowOurCp = ourChild.chosen?.evalCp ?? null;
    if (nowOurCp !== null) {
      const gain = nowOurCp - prevOurCp;
      if (nowOurCp >= 135 && gain >= 95) cur.oppMistake = 'mistake';
      else if (nowOurCp >= 80 && gain >= 65) cur.oppMistake = 'dubious';
    }

    // Practical trap tagging on preceding our-move
    if (
      item.parentOur?.chosen &&
      !item.parentOur.chosen.trap &&
      cur.oppMistake === 'mistake' &&
      cur.replyMeta &&
      cur.replyMeta.prob >= 0.2 &&
      cur.uci &&
      cur.san &&
      nowOurCp !== null
    ) {
      item.parentOur.chosen.trap = {
        replySan: cur.san,
        replyUci: cur.uci,
        replyProb: cur.replyMeta.prob,
        punishCp: nowOurCp,
      };
    }

    // Stop expanding refuted mistake lines (keep punishment crisp) or at depth/budget cap
    if (cur.oppMistake === 'mistake' || ourChild.plyFromRoot >= maxPlyFromRoot || expandedOurNodes >= maxPositions) {
      continue;
    }

    const nextReplies = await expandOpponent(ourChild, false);
    for (const r of nextReplies) {
      if (r.plyFromRoot < maxPlyFromRoot) {
        queue.push({
          node: r,
          parentOur: ourChild,
          linePreview: `${item.linePreview} ${ourChild.san ?? ''} ${r.san ?? ''}`.trim(),
        });
      }
    }
  }

  emitProgress('formatting');

  for (const repNode of rootReplies) pruneUnansweredOpponentLeaves(repNode, true);

  // 3. Build 1 clean PGN chapter per root opponent reply
  const chapters: RepertoireChapter[] = [];
  const eco = req.eco || '';
  const title = `${req.openingName} (${req.elo} Elo · ${styleLabel(req.style, lang)})`;
  const voice = createVoice();

  const chapterRoots = rootReplies.length ? rootReplies : [rootNode];
  for (let idx = 0; idx < chapterRoots.length; idx++) {
    const repNode = chapterRoots[idx];
    if (repNode !== rootNode && !repNode.children.length) continue;
    const useStandardStart = rootMovesSan.length > 0 || rootFen === START_FEN;
    const game = new Game(useStandardStart ? START_FEN : rootFen);
    const replyLabel = repNode.san ? repNode.san : req.openingName;

    game.headers.Event = title;
    game.headers.Site = 'Ruru Chess Repertoire';
    game.headers.Round = String(chapters.length + 1);
    if (req.side === 'white') {
      game.headers.White = req.openingName;
      game.headers.Black = `vs ${replyLabel}`;
    } else {
      game.headers.White = `vs ${replyLabel}`;
      game.headers.Black = req.openingName;
    }
    if (eco) game.headers.ECO = eco;
    game.headers.Result = '*';

    let cursor = game.root;
    if (useStandardStart && rootMovesSan.length) {
      const p = Position.fromFen(START_FEN);
      for (const s of rootMovesSan) {
        const m = p.parseSan(s);
        if (!m) break;
        cursor = game.addMove(cursor, m, p);
        p.makeMove(m);
      }
    }

    if (chapterParent !== rootNode && chapterParent.uci) {
      const p = cursor.position();
      const parentFen = cursor.fen;
      const m = p.parseUci(chapterParent.uci);
      if (m) {
        cursor = game.addMove(cursor, m, p);
        if (chapterParent.chosen) {
          const ann = annotateOurMove(chapterParent, parentFen, req.side, req.elo, req.style, lang, false, true, false, voice);
          if (ann.comment) cursor.comment = ann.comment;
          if (ann.nags.length) cursor.nags.push(...ann.nags);
          if (ann.shapes.length) cursor.shapes.push(...ann.shapes);
        }
      }
    }

    if (repNode !== rootNode && repNode.uci) {
      const p = cursor.position();
      const parentFen = cursor.fen;
      const m = p.parseUci(repNode.uci);
      if (m) {
        cursor = game.addMove(cursor, m, p);
        if (repNode.oppMistake === 'mistake') cursor.nags.push(2);
        else if (repNode.oppMistake === 'dubious') cursor.nags.push(6);
        const intro = buildChapterIntro(parentFen, repNode, req.side, req.elo, lang, voice);
        cursor.comment = intro.comment;
        cursor.shapes.push(...intro.shapes);
      }
    }

    const chStats = { lines: 0, positions: 1, maxFullMove: Math.ceil(cursor.ply / 2) };
    populateGameTree(game, cursor, repNode, req.side, req.elo, req.style, lang, true, voice, chStats);

    const pgn = writeGame(game, { maxLine: 90 }).trim();
    const freqPct = repNode.replyMeta ? Math.round(repNode.replyMeta.prob * 100) : 0;
    chapters.push({
      index: chapters.length + 1,
      title: `${chapters.length + 1}. ${replyLabel}${freqPct > 0 ? ` (${freqPct}%)` : ''}`,
      replySan: repNode.san ?? '',
      replyFreq: repNode.replyMeta?.prob ?? 0,
      lineCount: Math.max(1, chStats.lines),
      positionCount: chStats.positions,
      maxFullMove: chStats.maxFullMove,
      pgn,
    });
  }

  emitProgress('done');

  const pgns = chapters.map((c) => c.pgn);
  const totalLines = chapters.reduce((s, c) => s + c.lineCount, 0);
  const totalPositions = chapters.reduce((s, c) => s + c.positionCount, 0);
  const maxFullMove = chapters.reduce((m, c) => Math.max(m, c.maxFullMove), 0);

  return {
    title,
    eco,
    side: req.side,
    elo: req.elo,
    style: req.style,
    rootFen,
    rootMovesSan,
    chapters,
    pgns,
    combinedPgn: pgns.join('\n\n') + '\n',
    specialists,
    stats: {
      chapters: chapters.length,
      positions: totalPositions,
      totalLines,
      maxFullMove,
      signalsUsed: [...signalsUsedSet],
      specialistsUsed: selectedNames.slice(0, 5),
    },
  };
}
