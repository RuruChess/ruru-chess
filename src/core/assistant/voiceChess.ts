/**
 * Multilingual spoken chess normalizer & board-verified move parser (Phase 4 Voice Control).
 * Zero external dependencies, works 100% offline/locally:
 * - Normalizes Greek, English, German, French, Spanish, Portuguese, Russian, and Turkish spoken piece/square phrases.
 * - Disambiguates spoken moves against `Position.legalMoves()` so ambiguous phrases never play illegal moves.
 * - Exposes both `parseSpokenMoves(text, fen)` (strict pure move sequence -> instant 0-token execution)
 *   and `normalizeSpokenChessInPrompt(text, fen)` (cleans inline chess terms inside longer voice prompts).
 */
import { BISHOP, KING, KNIGHT, PAWN, Position, QUEEN, ROOK, START_FEN, moveFrom, moveTo, squareName } from '../chess.ts';

function stripDiacritics(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const PIECE_WORDS: Record<string, 'K' | 'Q' | 'R' | 'B' | 'N'> = {
  // Greek
  ιππος: 'N',
  ιππο: 'N',
  αλογο: 'N',
  αλογακι: 'N',
  καβαλαρης: 'N',
  εν: 'N',
  αξιωματικος: 'B',
  αξιωματικο: 'B',
  τρελος: 'B',
  τρελο: 'B',
  πυργος: 'R',
  πυργο: 'R',
  καστρο: 'R',
  αρ: 'R',
  βασιλισσα: 'Q',
  νταμα: 'Q',
  κιου: 'Q',
  βασιλιας: 'K',
  βασιλια: 'K',
  ρηγας: 'K',
  κει: 'K',
  // English
  knight: 'N',
  night: 'N',
  horse: 'N',
  bishop: 'B',
  rook: 'R',
  queen: 'Q',
  king: 'K',
  // German
  springer: 'N',
  laufer: 'B',
  turm: 'R',
  dame: 'Q',
  konig: 'K',
  // French
  cavalier: 'N',
  fou: 'B',
  tour: 'R',
  roi: 'K',
  // Spanish / Portuguese
  caballo: 'N',
  cavalo: 'N',
  alfil: 'B',
  bispo: 'B',
  torre: 'R',
  dama: 'Q',
  rey: 'K',
  rei: 'K',
  // Russian
  конь: 'N',
  слон: 'B',
  ладья: 'R',
  ферзь: 'Q',
  король: 'K',
  // Turkish
  at: 'N',
  fil: 'B',
  kale: 'R',
  vezir: 'Q',
  sah: 'K',
};

const FILE_WORDS: Record<string, string> = {
  // Direct latin
  a: 'a',
  b: 'b',
  c: 'c',
  d: 'd',
  e: 'e',
  f: 'f',
  g: 'g',
  h: 'h',
  // Greek letters & spoken names
  α: 'a',
  αλφα: 'a',
  ει: 'a',
  β: 'b',
  βητα: 'b',
  μπι: 'b',
  γ: 'c',
  γαμα: 'c',
  σι: 'c',
  σε: 'c',
  δ: 'd',
  δελτα: 'd',
  ντι: 'd',
  ε: 'e',
  εψιλον: 'e',
  ι: 'e',
  φ: 'f',
  εφ: 'f',
  φι: 'f',
  ζ: 'g',
  ζητα: 'g',
  τζι: 'g',
  γκι: 'g',
  η: 'h',
  ητα: 'h',
  ειτς: 'h',
  χ: 'h',
  // English NATO / homophones (only used immediately before a rank!)
  alpha: 'a',
  bravo: 'b',
  bee: 'b',
  charlie: 'c',
  see: 'c',
  sea: 'c',
  delta: 'd',
  dee: 'd',
  echo: 'e',
  foxtrot: 'f',
  ef: 'f',
  golf: 'g',
  gee: 'g',
  hotel: 'h',
  aitch: 'h',
};

const RANK_WORDS: Record<string, string> = {
  '1': '1',
  '2': '2',
  '3': '3',
  '4': '4',
  '5': '5',
  '6': '6',
  '7': '7',
  '8': '8',
  // Greek
  ενα: '1',
  δυο: '2',
  τρια: '3',
  τεσσερα: '4',
  πεντε: '5',
  εξι: '6',
  επτα: '7',
  εφτα: '7',
  οκτω: '8',
  οχτω: '8',
  // English
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  // Spanish / French / German / Portuguese basics
  uno: '1',
  dos: '2',
  tres: '3',
  cuatro: '4',
  cinco: '5',
  seis: '6',
  siete: '7',
  ocho: '8',
  un: '1',
  deux: '2',
  trois: '3',
  quatre: '4',
  cinq: '5',
  sept: '7',
  huit: '8',
  eins: '1',
  zwei: '2',
  drei: '3',
  vier: '4',
  funf: '5',
  sechs: '6',
  sieben: '7',
  acht: '8',
};

const CAPTURE_WORDS = new Set(['x', 'takes', 'captures', 'capture', 'by', 'τρωει', 'παιρνει', 'επι', 'στον', 'στην', 'στο', 'on', 'to', 'in']);
const FILLER_MOVE_WORDS = new Set(['check', 'mate', 'checkmate', 'σαχ', 'ματ', 'και', 'and', 'then', 'μετα', 'after']);

/**
 * Common STT/Whisper phonetic confusions for chess files (especially English /i:/ rhymes: b / e / p / d / c / g).
 * Checked ONLY against `Position.parseSan(...)` inside strict move parsing so normal prose is never altered.
 */
const PHONETIC_FILE_FALLBACKS: Record<string, readonly string[]> = {
  p: ['b', 'e', 'd'],
  pea: ['b', 'e'],
  pi: ['b', 'e'],
  πι: ['b', 'e'],
  i: ['e'],
  ee: ['e'],
  he: ['e'],
  eat: ['e'],
  be: ['b'],
  v: ['b'],
  vee: ['b'],
  t: ['d', 'c'],
  tee: ['d'],
  tea: ['d'],
  day: ['d'],
  z: ['c', 'g'],
  zee: ['c'],
  j: ['g'],
  jay: ['g'],
  s: ['f'],
  eff: ['f'],
  age: ['h'],
  eh: ['a', 'e'],
  hey: ['a', 'e'],
};

/** Whole-word homophones emitted by STT/Whisper for spoken chess squares (strict move-only parser). */
const WHOLE_WORD_SQUARE_CANDIDATES: Record<string, readonly string[]> = {
  before: ['b4', 'e4'],
  be4: ['b4'],
  eat4: ['e4'],
  eat5: ['e5'],
  he4: ['e4'],
  he5: ['e5'],
  see4: ['c4'],
  sea4: ['c4'],
  dee4: ['d4'],
  dee5: ['d5'],
  dee3: ['d3'],
  dee6: ['d6'],
  ef3: ['f3'],
  ef4: ['f4'],
  ef5: ['f5'],
  ef6: ['f6'],
  gee3: ['g3'],
  gee4: ['g4'],
  gee5: ['g5'],
  gee6: ['g6'],
};

/** Phonetic piece-letter mishearings (e.g. Whisper hears "Bf4" as "Pf4" or "Nf3" as "Mf3"). */
const PHONETIC_PIECE_FALLBACKS: Record<string, readonly string[]> = {
  p: ['B'],
  m: ['N'],
  v: ['B'],
  d: ['B'],
};

function tryPhoneticDirectMove(pos: Position, rawToken: string): number | null {
  const lower = stripDiacritics(rawToken);
  // 1. Whole-word square homophones (e.g. "before" -> b4 / e4)
  const wordCands = WHOLE_WORD_SQUARE_CANDIDATES[lower];
  if (wordCands) {
    for (const sq of wordCands) {
      const mv = pos.parseSan(sq);
      if (mv) return mv;
    }
  }
  // 2. Non-chess file letter + rank (e.g. "p4", "P4", "i4", "v4", "t5" -> try b4/e4/d4 etc.)
  const badFileSq = /^([pivtzjs])([1-8])([+#]?)$/i.exec(rawToken);
  if (badFileSq) {
    const fKey = badFileSq[1].toLowerCase();
    const rank = badFileSq[2];
    const cands = PHONETIC_FILE_FALLBACKS[fKey] ?? [];
    for (const file of cands) {
      const mv = pos.parseSan(`${file}${rank}`);
      if (mv) return mv;
    }
  }
  // 3. Phonetic piece prefix + square (e.g. "Pf4" -> "Bf4", "Mf3" -> "Nf3", "Pxc6" -> "Bxc6")
  const badPiece = /^([PMVDpmvd])([a-h]?[1-8]?x?[a-h][1-8])([+#]?)$/.exec(rawToken);
  if (badPiece) {
    const pCands = PHONETIC_PIECE_FALLBACKS[badPiece[1].toLowerCase()] ?? [];
    const rest = badPiece[2].toLowerCase();
    for (const piece of pCands) {
      const mv = pos.parseSan(`${piece}${rest}`);
      if (mv) return mv;
    }
  }
  return null;
}

const PIECE_CODE: Record<string, number> = {
  P: PAWN,
  N: KNIGHT,
  B: BISHOP,
  R: ROOK,
  Q: QUEEN,
  K: KING,
};

/** Normalize glued Greek letter + digit square tokens like `ε4`, `δ5`, `φ3`, `γ6`, `β4`, `α6`, `ζ3`, `η5` -> `e4`, `d5`, etc. */
function normalizeGreekSquareToken(tok: string): string {
  const m = /^([αβγδεφζηχΑΒΓΔΕΦΖΗΧ])([1-8])([+#]?)$/.exec(tok);
  if (!m) return tok;
  const fileMap: Record<string, string> = {
    α: 'a',
    β: 'b',
    γ: 'c',
    δ: 'd',
    ε: 'e',
    φ: 'f',
    ζ: 'g',
    η: 'h',
    χ: 'h',
  };
  const f = fileMap[m[1].toLowerCase()];
  return f ? `${f}${m[2]}${m[3]}` : tok;
}

/** Pre-normalize multi-word castling phrases and Greek glued squares before token scanning. */
function preNormalizeVoiceText(raw: string): string {
  let s = raw.trim();
  // Castling phrases (Unicode letter boundaries so Greek/Cyrillic match cleanly; long first so "queenside" isn't shadowed)
  s = s.replace(
    /(?<!\p{L})(μεγ[αά]λο\s+ροκ[εέ]|ροκ[εέ]\s+μεγ[αά]λο|long\s+castl(?:e|es|ing)?|castl(?:e|es|ing)?\s+(?:long|queenside|queen\s*side)|queenside\s+castl(?:e|es|ing)?|grand\s+roque|lange\s+rochade|enroque\s+largo|roque\s+grande)(?!\p{L})/giu,
    ' O-O-O ',
  );
  s = s.replace(
    /(?<!\p{L})(μικρ[οό]\s+ροκ[εέ]|ροκ[εέ]\s+μικρ[οό]|short\s+castl(?:e|es|ing)?|castl(?:e|es|ing)?\s+(?:short|kingside|king\s*side)|kingside\s+castl(?:e|es|ing)?|petit\s+roque|kurze\s+rochade|enroque\s+corto|roque\s+pequeno)(?!\p{L})/giu,
    ' O-O ',
  );
  // Bare "ροκέ" / "castles" defaults to kingside O-O
  s = s.replace(/(?<!\p{L})(ροκ[εέ]|castles)(?!\p{L})/giu, ' O-O ');
  // Clean punctuation separators between spoken moves (keep ! ? ; ; + # - =)
  s = s.replace(/[,·]/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export interface SpokenMovesResult {
  ucis: string[];
  sans: string[];
  finalFen: string;
}

/**
 * Strictly parse an ENTIRE spoken transcript as an ordered sequence of legal chess moves from `startFen`.
 * Returns `null` if ANY non-move coaching prose exists or ANY move is illegal/ambiguous,
 * ensuring full sentences like "play e4 and explain the plan" always route to the LLM!
 */
export function parseSpokenMoves(transcript: string, startFen = START_FEN): SpokenMovesResult | null {
  // Never treat a question (Latin ? or Greek ; / ;) as a bare spoken move sequence
  if (/[?;;]/.test(transcript)) return null;
  const pre = preNormalizeVoiceText(transcript);
  if (!pre || pre.length > 260) return null;

  let pos: Position;
  try {
    pos = Position.fromFen(startFen || START_FEN);
  } catch {
    return null;
  }

  // Strip trailing period only (e.g. STT adds a final "." to "e4 e5 Nf3.")
  const cleaned = pre.replace(/\.+$/, '').trim();
  if (!cleaned) return null;

  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  if (!rawTokens.length || rawTokens.length > 60) return null;

  const ucis: string[] = [];
  const sans: string[] = [];
  let i = 0;

  while (i < rawTokens.length) {
    let tok = rawTokens[i].replace(/^\d+\.(?:\.\.)?/, '');
    if (!tok) {
      i++;
      continue;
    }
    const normTok = stripDiacritics(tok);

    // Skip harmless filler words ONLY after at least 1 move (e.g. "check", "and", "σαχ")
    if (ucis.length > 0 && FILLER_MOVE_WORDS.has(normTok)) {
      i++;
      continue;
    }

    // 1. Direct SAN / castling / Greek glued square / STT-capitalized pawn or piece (e.g. "E4", "G3", "NF3", "BC4", "ε4", "O-O")
    const greekSq = normalizeGreekSquareToken(tok);
    let normCastle = greekSq
      .replace(/^0-0-0([+#]?)$/, 'O-O-O$1')
      .replace(/^0-0([+#]?)$/, 'O-O$1')
      .replace(/^o-o-o([+#]?)$/i, 'O-O-O$1')
      .replace(/^o-o([+#]?)$/i, 'O-O$1');
    // STT often capitalizes sentence-initial pawn moves ("E4", "G3", "B4") or ALL-CAPS pieces ("NF3", "BC4", "QXD5")
    if (/^[A-H][1-8][+#]?$/.test(normCastle)) {
      normCastle = normCastle.toLowerCase();
    } else if (/^[KQRBN][A-H]?[1-8]?[Xx]?[A-H][1-8](?:=[QRBN])?[+#]?$/.test(normCastle)) {
      normCastle = normCastle[0].toUpperCase() + normCastle.slice(1).toLowerCase().replace(/=([qrbn])/, (_, p: string) => `=${p.toUpperCase()}`);
    }
    const isUci = /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(normCastle);
    let directMv = isUci ? pos.parseUci(normCastle.toLowerCase()) : null;
    if (!directMv && /^(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[nrqk][a-h]?[1-8]?x?[a-h][1-8]|b[a-h][1-8])[+#]?$/i.test(normCastle)) {
      const sanCand =
        /^[nrqk]/.test(normCastle) || (/^b[a-h][1-8]/.test(normCastle) && !isUci)
          ? normCastle[0].toUpperCase() + normCastle.slice(1)
          : normCastle;
      directMv = pos.parseSan(sanCand);
    }
    if (!directMv) {
      directMv = tryPhoneticDirectMove(pos, normCastle);
    }
    if (directMv) {
      ucis.push(pos.moveToUci(directMv));
      sans.push(pos.san(directMv));
      pos.makeMove(directMv);
      i++;
      continue;
    }

    // 2. Spoken piece + optional capture + target square (e.g. "άλογο φ3", "knight takes f3", "βασίλισσα τρώει φ 7")
    const pieceLetter = PIECE_WORDS[normTok];
    if (pieceLetter) {
      let j = i + 1;
      let wantCapture = false;
      while (j < rawTokens.length && CAPTURE_WORDS.has(stripDiacritics(rawTokens[j]))) {
        const w = stripDiacritics(rawTokens[j]);
        if (w === 'x' || w === 'takes' || w === 'captures' || w === 'capture' || w === 'τρωει' || w === 'παιρνει' || w === 'επι') {
          wantCapture = true;
        }
        j++;
      }
      // Optional disambiguating file (e.g. "rook a e1" / "πύργος α ε1")
      let disambFile = '';
      let targetSq = '';
      if (j < rawTokens.length) {
        const sqDirect = normalizeGreekSquareToken(rawTokens[j]);
        if (/^[a-h][1-8][+#]?$/i.test(sqDirect)) {
          targetSq = sqDirect.slice(0, 2).toLowerCase();
          j++;
        } else if (j + 1 < rawTokens.length) {
          const f1 = FILE_WORDS[stripDiacritics(rawTokens[j])];
          const r1 = RANK_WORDS[stripDiacritics(rawTokens[j + 1])];
          if (f1 && r1) {
            targetSq = `${f1}${r1}`;
            j += 2;
          } else if (f1 && j + 1 < rawTokens.length) {
            // Check disambFile + square ("rook a e1" or "rook a e 1")
            const nextSq = normalizeGreekSquareToken(rawTokens[j + 1]);
            if (/^[a-h][1-8][+#]?$/i.test(nextSq)) {
              disambFile = f1;
              targetSq = nextSq.slice(0, 2).toLowerCase();
              j += 2;
            } else if (j + 2 < rawTokens.length) {
              const f2 = FILE_WORDS[stripDiacritics(rawTokens[j + 1])];
              const r2 = RANK_WORDS[stripDiacritics(rawTokens[j + 2])];
              if (f2 && r2) {
                disambFile = f1;
                targetSq = `${f2}${r2}`;
                j += 3;
              }
            }
          }
        }
      }
      if (!targetSq) return null;

      // Resolve via SAN or unique legal move matching piece + target square
      const sanAttempt = `${pieceLetter}${disambFile}${wantCapture ? 'x' : ''}${targetSq}`;
      let mv = pos.parseSan(sanAttempt) || pos.parseSan(`${pieceLetter}${disambFile}x${targetSq}`) || pos.parseSan(`${pieceLetter}${disambFile}${targetSq}`);
      if (!mv) {
        const wantCode = PIECE_CODE[pieceLetter];
        const matches = pos.legalMoves().filter((m) => {
          const p = pos.board[moveFrom(m)] & 7;
          if (p !== wantCode) return false;
          if (squareName(moveTo(m)) !== targetSq) return false;
          if (disambFile && squareName(moveFrom(m))[0] !== disambFile) return false;
          return true;
        });
        if (matches.length === 1) mv = matches[0];
      }
      if (!mv) return null;
      ucis.push(pos.moveToUci(mv));
      sans.push(pos.san(mv));
      pos.makeMove(mv);
      i = j;
      continue;
    }

    // 3. Spoken pawn move: "<file> <rank>" (e.g. "έψιλον τέσσερα", "e four", "p four" -> b4/e4) OR "<file> takes <file> <rank>"
    const f1 = FILE_WORDS[normTok];
    const fallbackFiles = !f1 ? PHONETIC_FILE_FALLBACKS[normTok] : undefined;
    if ((f1 || fallbackFiles) && i + 1 < rawTokens.length) {
      const r1 = RANK_WORDS[stripDiacritics(rawTokens[i + 1])];
      if (r1) {
        const fileList = f1 ? [f1] : fallbackFiles!;
        let mv: number | null = null;
        for (const candFile of fileList) {
          mv = pos.parseSan(`${candFile}${r1}`);
          if (mv) break;
        }
        if (mv) {
          ucis.push(pos.moveToUci(mv));
          sans.push(pos.san(mv));
          pos.makeMove(mv);
          i += 2;
          continue;
        }
      }
      // Pawn capture: "<file> takes <sq>" or "<file> takes <file2> <rank2>"
      if (f1 && CAPTURE_WORDS.has(stripDiacritics(rawTokens[i + 1]))) {
        let j = i + 2;
        let sq = '';
        if (j < rawTokens.length) {
          const direct = normalizeGreekSquareToken(rawTokens[j]);
          if (/^[a-h][1-8][+#]?$/i.test(direct)) {
            sq = direct.slice(0, 2).toLowerCase();
            j++;
          } else if (j + 1 < rawTokens.length) {
            const f2 = FILE_WORDS[stripDiacritics(rawTokens[j])];
            const r2 = RANK_WORDS[stripDiacritics(rawTokens[j + 1])];
            if (f2 && r2) {
              sq = `${f2}${r2}`;
              j += 2;
            }
          }
        }
        if (sq) {
          const mv = pos.parseSan(`${f1}x${sq}`);
          if (mv) {
            ucis.push(pos.moveToUci(mv));
            sans.push(pos.san(mv));
            pos.makeMove(mv);
            i = j;
            continue;
          }
        }
      }
    }

    // Any unrecognized word means this is a general voice prompt, NOT a bare move sequence
    return null;
  }

  if (!ucis.length) return null;
  return { ucis, sans, finalFen: pos.fen() };
}

/**
 * Clean inline spoken chess phrases inside a longer voice prompt (e.g. "παίξε άλογο φ3 και βάλε πράσινο βελάκι στο ε5"
 * -> "παίξε Nf3 και βάλε πράσινο βελάκι στο e5") so both the LLM and the fast-path see crisp chess notation.
 */
export function normalizeSpokenChessInPrompt(transcript: string, startFen = START_FEN): string {
  const pure = parseSpokenMoves(transcript, startFen);
  if (pure) return pure.sans.join(' ');

  let out = preNormalizeVoiceText(transcript);
  // Replace inline "<greek/english piece> [takes] <sq>" (e.g. "άλογο φ3", "knight f3", "βασίλισσα ε2")
  const tokens = out.split(' ');
  const rebuilt: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const raw = tokens[i];
    const cleanWord = stripDiacritics(raw.replace(/[.,!?;:]+$/g, ''));
    const piece = PIECE_WORDS[cleanWord];
    if (piece && i + 1 < tokens.length) {
      let j = i + 1;
      let cap = false;
      if (CAPTURE_WORDS.has(stripDiacritics(tokens[j]))) {
        const w = stripDiacritics(tokens[j]);
        if (w === 'x' || w === 'takes' || w === 'captures' || w === 'τρωει' || w === 'παιρνει' || w === 'επι') cap = true;
        j++;
      }
      if (j < tokens.length) {
        const sq = normalizeGreekSquareToken(tokens[j].replace(/[.,!?;:]+$/g, ''));
        const punct = /[.,!?;:]+$/.exec(tokens[j])?.[0] ?? '';
        if (/^[a-h][1-8]$/i.test(sq)) {
          rebuilt.push(`${piece}${cap ? 'x' : ''}${sq.toLowerCase()}${punct}`);
          i = j;
          continue;
        }
        if (j + 1 < tokens.length) {
          const f = FILE_WORDS[stripDiacritics(tokens[j])];
          const r = RANK_WORDS[stripDiacritics(tokens[j + 1].replace(/[.,!?;:]+$/g, ''))];
          const punct2 = /[.,!?;:]+$/.exec(tokens[j + 1])?.[0] ?? '';
          if (f && r) {
            rebuilt.push(`${piece}${cap ? 'x' : ''}${f}${r}${punct2}`);
            i = j + 1;
            continue;
          }
        }
      }
    }
    // Replace standalone Greek square tokens like `ε4` -> `e4` (preserving trailing punctuation)
    const stripped = raw.replace(/[.,!?;:]+$/g, '');
    const punct = raw.slice(stripped.length);
    const sqNorm = normalizeGreekSquareToken(stripped);
    if (sqNorm !== stripped) {
      rebuilt.push(sqNorm + punct);
      continue;
    }
    rebuilt.push(raw);
  }
  out = rebuilt.join(' ').trim();
  return out;
}

const VOICE_STOP_RE =
  /^(?:(?:i\s+want\s+to|want\s+to|please|can\s+you|could\s+you|θελω\s+να|μπορεις\s+να|παρακαλω)\s+)*(?:κλεισε|κλεισω|σταματα|σταματησω|σβησε|σβησω|παυση|τελος|τερματισε|τερματισω|βγες|βγω\s+απο|stop|close|end|exit|leave|quit|pause|mute|turn\s+off|shut\s+off|disable)\s+(?:απο\s+)?(?:το\s+|την\s+|τη\s+|του\s+|της\s+|the\s+|my\s+)?(?:record|recording|ρεκορντ|εγγραφη|εγγραφης|ηχογραφηση|ηχογραφησης|μικροφωνο|μικροφωνου|mic|microphone|φωνη|φωνης|φωνητικη\s+λειτουργια|voice(?:\s+mode|\s+input|\s+ended|\s+listening)?|listening|να\s+ακους)(?:\s+(?:mode|ended|off|please|παρακαλω|τωρα|now))*$/i;

/**
 * Returns true when the user spoke an explicit command to stop continuous live voice listening
 * (e.g. "κλείσε το record", "κλείσε το μικρόφωνο", "θέλω να κλείσω τη φωνή", "stop listening", "I want to leave voice mode").
 */
export function isVoiceStopCommand(transcript: string): boolean {
  const clean = stripDiacritics(transcript)
    .replace(/[.,!?;:«»"'()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length > 72) return false;
  return VOICE_STOP_RE.test(clean);
}
