/**
 * Προαιρετικό μοντέλο συμβόλων (`chess-glyphs.onnx`, δεν είναι μέρος του Ruru): διαβάζει έναν γλύφο της σελίδας ως μία
 * από τις κλάσεις του (σύμβολα αξιολόγησης, προθέματα, κομμάτια, γράμματα, ψηφία). Εδώ ό,τι δεν χρειάζεται το
 * onnxruntime: το περιγραφικό αρχείο του μοντέλου, η εικόνα εισόδου (ίδια byte προς byte με της εκπαίδευσης), οι
 * πιθανότητες, το γεωμετρικό βέτο και η απόφαση αν ένα σύμβολο γράφεται στο κείμενο. Η εκτέλεση είναι στο `ppocr-worker.ts`.
 *
 * Αρχή: το μοντέλο προτείνει, δεν ξαναγράφει σιωπηλά. Γράφει σύμβολο μόνο όπου η ανάγνωση κειμένου δεν έδωσε κάτι
 * χρήσιμο (τίποτα, ιδεόγραμμα, ψηφίο κολλημένο στην κίνηση, χαμηλή σιγουριά) ή όπου δεν μπορούσε να το δώσει (⩲ ⩱ ⌓…
 * δεν υπάρχουν στο λεξικό της), με μεγάλη σιγουριά, και μόνο σύμβολο που ταιριάζει στη θέση του (μετά ή πριν από κίνηση).
 */
import type { Box } from './figurines.ts';
import type { Gray } from './vision.ts';

/** πλευρά της εικόνας εισόδου */
export const GLYPH_SIDE = 32;
/** πόσες υποψήφιες κλάσεις κοιτάζει το βέτο όταν η πρώτη δεν χωρά (όπως το `CANDIDATAS` του μοντέλου) */
export const CANDIDATES = 12;
/** σιγουριά για να γραφτεί σύμβολο μόνο με τη γνώμη του μοντέλου */
export const P_ALONE = 0.9;
/** σιγουριά όταν συμφωνούν και οι κανόνες σχήματος (`symbolOf`) */
export const P_AGREE = 0.6;

export interface GlyphManifest {
  /** ονόματα εισόδου και εξόδου του γράφου */
  input: string;
  output: string;
  /** οι κλάσεις με τη σειρά των logits ('' = κλάση που δεν γράφεται ποτέ, π.χ. με χαρακτήρα ελέγχου) */
  classes: string[];
  /** θερμοκρασία των πιθανοτήτων (1 αν εφαρμόζεται ήδη μέσα στο μοντέλο) */
  temperature: number;
  /** sha256 του .onnx, αν το δίνει το περιγραφικό αρχείο */
  onnxSha: string | null;
}

/** τιμή πίνακα μόνο για δικό του κλειδί (οι κλάσεις έρχονται από αρχείο: όχι `constructor`, `toString`… του Object) */
const own = <T>(t: Readonly<Record<string, T>>, k: string): T | undefined => (Object.hasOwn(t, k) ? t[k] : undefined);

const record = (x: unknown, what: string): Record<string, unknown> => {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(`Μοντέλο συμβόλων: λείπει το «${what}»`);
  return x as Record<string, unknown>;
};

/** Ελέγχει το περιγραφικό αρχείο (`chess-glyphs.json`): σφάλμα αν το μοντέλο δεν είναι αυτό που περιμένει ο κώδικας. */
export function readGlyphManifest(j: unknown): GlyphManifest {
  const m = record(j, 'manifest');
  if (m.kind !== 'chess-glyphs') throw new Error('Μοντέλο συμβόλων: δεν είναι chess-glyphs');
  const input = record(m.input, 'input');
  const output = record(m.output, 'output');
  const shape = input.shape;
  if (!Array.isArray(shape) || shape.length !== 4 || shape[1] !== 1 || shape[2] !== GLYPH_SIDE || shape[3] !== GLYPH_SIDE)
    throw new Error(`Μοντέλο συμβόλων: είσοδος ${JSON.stringify(shape)} αντί για [N, 1, ${GLYPH_SIDE}, ${GLYPH_SIDE}]`);
  const range = input.range;
  if (input.color !== 'gray' || input.resize !== 'linear' || !Array.isArray(range) || range[0] !== 0 || range[1] !== 1)
    throw new Error('Μοντέλο συμβόλων: η είσοδος δεν είναι γκρι 0…1 με γραμμική αλλαγή μεγέθους');
  const classes = output.classes;
  if (!Array.isArray(classes) || classes.length < 2 || !classes.every((c): c is string => typeof c === 'string') || new Set(classes).size !== classes.length)
    throw new Error('Μοντέλο συμβόλων: άκυρος κατάλογος κλάσεων');
  const t = m.temperature_applied === true ? 1 : m.temperature;
  if (typeof t !== 'number' || !(t > 0) || typeof input.name !== 'string' || typeof output.name !== 'string')
    throw new Error('Μοντέλο συμβόλων: λείπει η θερμοκρασία ή τα ονόματα εισόδου/εξόδου');
  const sha = m.onnx_sha256;
  return {
    input: input.name,
    output: output.name,
    // (κλάση με χαρακτήρα ελέγχου, π.χ. «č\t»: δεν γράφεται ποτέ, αλλά μετρά ως «κείμενο»)
    classes: classes.map((c) => (/[\u0000-\u001f\u007f]/.test(c) ? '' : c)),
    temperature: t,
    onnxSha: typeof sha === 'string' && /^[0-9a-f]{64}$/.test(sha) ? sha : null,
  };
}

/** στρογγυλοποίηση στον πλησιέστερο άρτιο στο μισό (όπως το `cvRound`) */
const rint = (v: number) => {
  const r = Math.round(v);
  return r - v === 0.5 && r % 2 !== 0 ? r - 1 : r;
};

/** θέσεις και συντελεστές (×2048) της γραμμικής παρεμβολής του cv2 σε έναν άξονα */
function cvCoefs(src: number, dst: number, clampLast: boolean): { ofs: Int32Array; a: Int32Array } {
  const scale = 1 / (dst / src);
  const ofs = new Int32Array(dst);
  const a = new Int32Array(dst * 2);
  for (let d = 0; d < dst; d++) {
    let f = Math.fround((d + 0.5) * scale - 0.5);
    let s = Math.floor(f);
    f = Math.fround(f - s);
    if (clampLast) {
      if (s < 0) {
        f = 0;
        s = 0;
      }
      if (s >= src - 1) {
        f = 0;
        s = src - 1;
      }
    }
    ofs[d] = s;
    a[2 * d] = rint(Math.fround(1 - f) * 2048);
    a[2 * d + 1] = rint(f * 2048);
  }
  return { ofs, a };
}

/**
 * `cv2.resize(img, (W, H))` για γκρι 8 bit (INTER_LINEAR), ίδιο byte προς byte με το OpenCV 4.x: συντελεστές σταθερής
 * υποδιαστολής ×2048, ο κάθετος συνδυασμός όπως στον κώδικα SIMD (με τις αποκοπές του), και η υποδιπλασίαση ακριβώς ×2
 * που το OpenCV την κάνει μέσο όρο 2×2 (INTER_AREA). Ελέγχεται με τιμές του cv2 στο tests/glyphnet.test.ts.
 */
export function cv2Resize(img: Gray, W: number, H: number): Uint8Array {
  const { w, h, px } = img;
  const out = new Uint8Array(W * H);
  if (w === 2 * W && h === 2 * H) {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = 2 * y * w + 2 * x;
        out[y * W + x] = (px[i] + px[i + 1] + px[i + w] + px[i + w + 1] + 2) >> 2;
      }
    return out;
  }
  const X = cvCoefs(w, W, true);
  // (στον κάθετο άξονα οι συντελεστές μένουν όπως βγαίνουν· οι γραμμές έξω από την εικόνα γίνονται η γραμμή της άκρης)
  const Y = cvCoefs(h, H, false);
  const row = (sy: number, r: Int32Array) => {
    const o = Math.min(h - 1, Math.max(0, sy)) * w;
    for (let x = 0; x < W; x++) {
      const s = X.ofs[x];
      r[x] = s + 1 < w ? px[o + s] * X.a[2 * x] + px[o + s + 1] * X.a[2 * x + 1] : px[o + s] * 2048;
    }
  };
  const r0 = new Int32Array(W);
  const r1 = new Int32Array(W);
  for (let y = 0; y < H; y++) {
    row(Y.ofs[y], r0);
    row(Y.ofs[y] + 1, r1);
    const b0 = Y.a[2 * y];
    const b1 = Y.a[2 * y + 1];
    for (let x = 0; x < W; x++) {
      const v = ((((r0[x] >> 4) * b0) >> 16) + (((r1[x] >> 4) * b1) >> 16) + 2) >> 2;
      out[y * W + x] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return out;
}

/**
 * Η εικόνα εισόδου ενός γλύφου, όπως στην εκπαίδευση: το απόκομμα ακριβώς στα όρια του μελανιού (`b`, όρια μέσα),
 * τεντωμένο σε 32×32 χωρίς τις αναλογίες του, γκρι 0…1 (0 = μαύρο, χωρίς κατώφλι). Γράφεται στο `out` από τη θέση `off`.
 */
export function glyphTensor(img: Gray, b: Box, out: Float32Array, off: number): void {
  const x0 = Math.max(0, Math.min(img.w - 1, Math.round(b.x0)));
  const y0 = Math.max(0, Math.min(img.h - 1, Math.round(b.y0)));
  const w = Math.max(1, Math.min(img.w, Math.round(b.x1) + 1) - x0);
  const h = Math.max(1, Math.min(img.h, Math.round(b.y1) + 1) - y0);
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) px.set(img.px.subarray((y0 + y) * img.w + x0, (y0 + y) * img.w + x0 + w), y * w);
  const v = cv2Resize({ w, h, px }, GLYPH_SIDE, GLYPH_SIDE);
  for (let i = 0; i < v.length; i++) out[off + i] = v[i] / 255;
}

/** Οι πιθανότητες μιας γραμμής των logits (softmax με θερμοκρασία). */
export function glyphProbs(logits: Float32Array, row: number, n: number, temperature: number): Float32Array {
  const p = new Float32Array(n);
  let mx = -Infinity;
  for (let i = 0; i < n; i++) mx = Math.max(mx, logits[row * n + i] / temperature);
  let s = 0;
  for (let i = 0; i < n; i++) s += p[i] = Math.exp(logits[row * n + i] / temperature - mx);
  for (let i = 0; i < n; i++) p[i] /= s;
  return p;
}

export interface Guess {
  cls: string;
  p: number;
}

/** Οι `k` πιθανότερες κλάσεις, με τη σειρά. */
export function topGuesses(p: Float32Array, classes: readonly string[], k = CANDIDATES): Guess[] {
  const idx = Array.from(p.keys()).sort((a, b) => p[b] - p[a]).slice(0, k);
  return idx.map((i) => ({ cls: classes[i] ?? '', p: p[i] }));
}

// ---------------------------------------------------------------------------
// γεωμετρικό βέτο (το `core/proporcao.py` του μοντέλου): το τέντωμα σε 32×32 πετά τις αναλογίες και το μέγεθος του γλύφου,
// άρα μια τελεία, ένα «I», μια παύλα ή ένα «=» και ένα «:» μπορεί να φαίνονται ίδια στο μοντέλο. Η γεωμετρία δεν διαλέγει
// ποτέ κλάση: μόνο απορρίπτει την αδύνατη, και η επόμενη του μοντέλου παίρνει τη θέση της.

/** λόγος πλάτους/ύψους όπου υπάρχει κάθε κλάση (όσες δεν είναι εδώ δεν απορρίπτονται ποτέ) */
export const ENVELOPE: Readonly<Record<string, readonly [number, number]>> = {
  '-': [1.6, Infinity],
  '–': [1.6, Infinity],
  '—': [1.6, Infinity],
  _: [1.6, Infinity],
  I: [0, 0.8],
  l: [0, 0.8],
  '1': [0, 0.8],
  '|': [0, 0.8],
  // (το «=» έχει για το μοντέλο σχεδόν την ίδια εικόνα με το «:» όρθιο: χωρίς αυτά κερδίζει το «:»)
  ':': [0, 0.8],
  ';': [0, 0.8],
  '.': [0.5, 1.6],
  '•': [0.5, 1.6],
  '■': [0.5, 1.6],
};
/** μεγαλύτερη πλευρά ÷ ύψος αναφοράς της σελίδας: η τελεία και το γεμάτο τετράγωνο διαφέρουν μόνο στο μέγεθος */
export const SIZE: Readonly<Record<string, readonly [number, number]>> = {
  '.': [0, 0.7],
  '•': [0, 0.7],
  '■': [0.7, Infinity],
};
/** πόσες φορές ψηλότερο από το μικρό κουτί (τελεία, κόμμα) είναι το γράμμα της γραμμής του */
const LETTER_OVER_SMALL = [2.5, 10] as const;

/**
 * Το ύψος αναφοράς της σελίδας: η διάμεσος του ύψους όλων των γλύφων (`bands`: [πάνω, κάτω] σε συντεταγμένες της σελίδας,
 * όρια μέσα). Εκτός όταν η διάμεσος είναι των μικρών (σελίδα περιεχομένων με τελείες): τότε η διάμεσος των γραμμάτων που
 * τις στεγάζουν.
 */
export function refHeight(bands: ReadonlyArray<readonly [number, number]>): number | null {
  const ok = bands.filter(([a, b]) => b >= a);
  if (!ok.length) return null;
  const hs = ok.map(([a, b]) => b - a + 1).sort((a, b) => a - b);
  const med = hs[hs.length >> 1];
  const letters = ok.filter(([a, b]) => b - a + 1 >= LETTER_OVER_SMALL[0] * med && b - a + 1 <= LETTER_OVER_SMALL[1] * med).sort((p, q) => p[0] - q[0]);
  if (letters.length) {
    const merged: Array<[number, number]> = [];
    for (const [a, b] of letters) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    const centres = ok.filter(([a, b]) => b - a + 1 === med).map(([a, b]) => (a + b) / 2);
    const inside = centres.filter((c) => merged.some(([a, b]) => c >= a && c <= b)).length;
    if (2 * inside > centres.length) {
      const lh = letters.map(([a, b]) => b - a + 1).sort((a, b) => a - b);
      return lh[lh.length >> 1];
    }
  }
  return med;
}

/** Αν η γεωμετρία του γλύφου (πλάτος, ύψος σε pixel) επιτρέπει αυτή την κλάση. */
export function fits(cls: string, w: number, h: number, ref: number | null): boolean {
  if (w <= 0 || h <= 0) return true;
  const env = own(ENVELOPE, cls);
  if (!env) return true;
  const r = w / h;
  if (r < env[0] || r > env[1]) return false;
  const size = own(SIZE, cls);
  if (!size || !ref || ref <= 0) return true;
  const s = Math.max(w, h) / ref;
  return s >= size[0] && s <= size[1];
}

/** Η πρώτη υποψήφια (με τη σειρά του μοντέλου) που επιτρέπει η γεωμετρία· null: καμία, μένει η ανάγνωση που υπάρχει. */
export function choose(top: readonly Guess[], w: number, h: number, ref: number | null): Guess | null {
  return top.find((g) => fits(g.cls, w, h, ref)) ?? null;
}

// ---------------------------------------------------------------------------
// τι σημαίνει κάθε κλάση για το Ruru

/**
 * `suffix`: σύμβολο αξιολόγησης μετά από κίνηση· `prefix`: πριν από κίνηση· `piece`: κομμάτι (στοιχείο για τα σύμβολα
 * κομματιών, δεν γράφεται εδώ)· `mark`: σύμβολο χωρίς NAG ή με σημασία που δεν έχει επιβεβαιωθεί (δεν γράφεται)·
 * `text`: γράμμα, ψηφίο, σημείο στίξης (ο γλύφος δεν είναι σύμβολο).
 */
export type GlyphKind = 'suffix' | 'prefix' | 'piece' | 'mark' | 'text';

/** κλάση → το κείμενο που γράφεται (αυτό που διαβάζει η `nagsOf` του `core/bookparse.ts`) */
const SUFFIX_TEXT: Readonly<Record<string, string>> = {
  '!': '!',
  '?': '?',
  '!!': '!!',
  '??': '??',
  '!?': '!?',
  '?!': '?!',
  '±': '±',
  '∓': '∓',
  '⩲': '⩲',
  '⩱': '⩱',
  '∞': '∞',
  '=': '=',
  '+-': '+−',
  '-+': '−+',
  '□': '□',
  '↑': '↑',
  '→': '→',
  '⇄': '⇄',
  '⟳': '⟳',
  '⨀': '⨀',
  // πίεση χρόνου: κλάση των νεότερων μοντέλων (το παλιό έβγαζε «♔» πάνω στο ⊕)
  '⊕': '⊕',
  // το «⯹» (= πάνω από ∞) δεν το σχεδιάζει καμία γραμματοσειρά των Windows
  '⯹': '=/∞',
};
const PREFIX_TEXT: Readonly<Record<string, string>> = { Δ: '∆', '⌓': '⌓' };
const PIECE_RE = /[♔♕♖♗♘♙]/;
/**
 * Σύμβολα που δεν γράφονται: χωρίς NAG στο PGN (○ ⇔ ⇗ ⊞ ⟪ ✕ ⊥ ∟ ⨼ ⯺–⯽ ⮜ ⮞ ★ ☆ ■) ή με σημασία που διαφέρει από βιβλίο σε
 * βιβλίο (△ ▼ σειρά παικτών, ⬄, ✝, © πνευματικά δικαιώματα, 🗸).
 */
const MARK_RE = /^(?:[○⇔⇗⊞⟪✕⊥∟⨼⮜⮞⬄★☆■△▼✝©⯺⯻⯼⯽]|🗸)$/u;

export function glyphKind(cls: string): GlyphKind {
  if (own(SUFFIX_TEXT, cls)) return 'suffix';
  if (own(PREFIX_TEXT, cls)) return 'prefix';
  if (PIECE_RE.test(cls)) return 'piece';
  if (MARK_RE.test(cls)) return 'mark';
  return 'text';
}

/** Το κείμενο που γράφεται για μια κλάση συμβόλου ('' για ό,τι δεν γράφεται). */
export function glyphText(cls: string): string {
  return own(SUFFIX_TEXT, cls) ?? own(PREFIX_TEXT, cls) ?? '';
}

/** σύγκριση αναγνώσεων: οι παραλλαγές ενός συμβόλου γράφονται ίδια */
const fold = (s: string) => s.replace(/[–−—]/g, '-').replace(/⇆/g, '⇄').replace(/Δ/g, '∆').replace(/⯹/g, '=/∞');
/** χαρακτήρες που η ανάγνωση κειμένου βγάζει πάνω σε ό,τι δεν ξέρει (ιδεογράμματα, πλήρους πλάτους, �) */
const JUNK_RE = /^[㐀-鿿豈-﫿＀-￯�]+$/;
/** ανάγνωση που είναι σύμβολο και όχι κείμενο (καμία λέξη ή ψηφίο) */
const SYMBOLIC_RE = /^[^\p{L}\p{N}\s]+$/u;
/** ό,τι ο parser δέχεται μόνο πριν από κίνηση (`PREFIX_NAGS`): κολλητά μετά από κίνηση είναι λάθος ανάγνωση (το ⇄ ως «≤») */
const PREFIX_ONLY_RE = /^[⌓≤]$/;

export interface Site {
  /** μετά από κίνηση (σύμβολο αξιολόγησης) ή πριν από κίνηση (πρόθεμα) */
  ctx: 'suffix' | 'prefix';
  /** οι υποψήφιες κλάσεις του μοντέλου, με τη σειρά του (ως `CANDIDATES`) */
  top: readonly Guess[];
  /** πλάτος και ύψος του γλύφου σε pixel */
  w: number;
  h: number;
  /** ύψος αναφοράς της σελίδας (`refHeight`) */
  ref: number | null;
  /** ό,τι διάβασε πάνω στον γλύφο η ανάγνωση κειμένου ('' αν τίποτα) και η μικρότερη σιγουριά της */
  ocr: string;
  ocrP: number;
  /** ψηφίο κολλημένο στο τετράγωνο της κίνησης («Rf52»): το `imageRepair` θα το έσβηνε */
  glued: boolean;
  /** η γνώμη των κανόνων σχήματος (`symbolOf`) για τον ίδιο γλύφο, ή null */
  rule: string | null;
}

export interface Verdict {
  /** `write`: γράφεται το `text`· `same`: η ανάγνωση κειμένου λέει ήδη το ίδιο· `keep`: μένει ό,τι διαβάστηκε */
  action: 'write' | 'same' | 'keep';
  text: string;
  cls: string;
  p: number;
  /** γιατί (για την αναφορά): veto, kind, rule, ocr, junk, outside, place, same */
  why: string;
}

/**
 * Η απόφαση για έναν γλύφο. `ocrCan`: αν η ανάγνωση κειμένου μπορεί να γράψει αυτό το κείμενο (το λεξικό της). Γράφει
 * μόνο όταν η πρώτη κλάση του μοντέλου (μετά το βέτο) είναι σύμβολο της θέσης, οι κανόνες σχήματος δεν διαφωνούν, η
 * σιγουριά φτάνει, και η ανάγνωση κειμένου είτε δεν έδωσε κάτι χρήσιμο, είτε έδωσε σύμβολο που δεν θα μπορούσε να είναι
 * αυτό (λείπει από το λεξικό της), είτε έδωσε μετά από κίνηση σύμβολο που μπαίνει μόνο πριν από κίνηση («e4≤»).
 */
export function decide(s: Site, ocrCan: (text: string) => boolean): Verdict {
  const pick = choose(s.top, s.w, s.h, s.ref);
  if (!pick) return { action: 'keep', text: '', cls: '', p: 0, why: 'veto' };
  const kind = glyphKind(pick.cls);
  const text = glyphText(pick.cls);
  const v = (action: Verdict['action'], why: string): Verdict => ({ action, text, cls: pick.cls, p: pick.p, why });
  if (kind !== s.ctx) return v('keep', 'kind');
  const ocr = s.ocr.trim();
  if (ocr && fold(ocr) === fold(text)) return v('same', 'same');
  if (s.rule && fold(s.rule) !== fold(text)) return v('keep', 'rule');
  const need = s.rule ? P_AGREE : P_ALONE;
  if (pick.p < need) return v('keep', 'low');
  if (!ocr || JUNK_RE.test(ocr) || s.glued || s.ocrP < 0.5) return v('write', 'junk');
  if (SYMBOLIC_RE.test(ocr) && !ocrCan(text)) return v('write', 'outside');
  if (s.ctx === 'suffix' && PREFIX_ONLY_RE.test(ocr)) return v('write', 'place');
  return v('keep', 'ocr');
}

/** οικογένειες χαρακτήρων που το τέντωμα σε 32×32 κάνει ίδιους (κεφαλαία/πεζά, l I 1 |, O 0, παύλες) */
const PROBE_FOLD: Readonly<Record<string, string>> = { I: 'l', '1': 'l', '|': 'l', '0': 'o', O: 'o', '–': '-', '—': '-', '−': '-', '’': "'", '‘': "'" };

/** Αν η κλάση του μοντέλου λέει το ίδιο με έναν χαρακτήρα της ανάγνωσης κειμένου (έλεγχος γραμματοσειράς της σελίδας). */
export function sameReading(cls: string, ch: string): boolean {
  const f = (s: string) => [...s].map((c) => own(PROBE_FOLD, c) ?? c.toLowerCase()).join('');
  return cls !== '' && f(cls) === f(ch);
}
