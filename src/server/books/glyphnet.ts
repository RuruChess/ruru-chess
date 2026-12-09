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
import { probeGlyphs, symbolSites, type Box, type PLine, type SymSite } from './figurines.ts';
import { symbolOf } from './symbols.ts';
import { resize, type Gray } from './vision.ts';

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
  // όρθιο και στενό: ως 0,30 σε ό,τι μετρήθηκε (41 σημαδεμένα σε σελίδες βιβλίων, 43 γραμμένα σε σάρωση 150 dpi του 1 bit)·
  // δύο «!» κολλημένα σε έναν γλύφο (έντονο «!!» σε χαμηλή ανάλυση) μετρούν 0,56 και δεν είναι «!»
  '!': [0, 0.45],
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
/** κλάσεις παύλας (το μείον του +− και −+ είναι για το μοντέλο μια από αυτές) */
const DASH_RE = /^[-–—−]$/;
/**
 * Πόσο σίγουρο είναι το μοντέλο ότι ο γλύφος είναι παύλα: το άθροισμα των κλάσεων παύλας που επιτρέπει η γεωμετρία. Το
 * μοντέλο μοιράζει την ίδια παύλα ανάμεσά τους (π.χ. «—» 0,63, «–» 0,10, «-» 0,06), και στο ζεύγος γράφονται όλες «−».
 */
const dashP = (s: Site) => s.top.reduce((n, g) => (DASH_RE.test(g.cls) && fits(g.cls, s.w, s.h, s.ref) ? n + g.p : n), 0);
/** σιγουριά κάτω από την οποία το μοντέλο «δεν ξέρει» */
const P_UNSURE = 0.5;
/**
 * Σύμβολα που το μοντέλο σχεδόν δεν ξέρει (λίγα δείγματα στην εκπαίδευση) αλλά οι κανόνες σχήματος τα βλέπουν από τη
 * δομή τους: η γνώμη των κανόνων → οι κλάσεις του μοντέλου που τους μοιάζουν (⨀: κύκλος με τελεία, που το μοντέλο
 * διαβάζει «O»· ⯹: «=» πάνω από «∞», που το μοντέλο δεν αναγνωρίζει σε άγνωστη γραμματοσειρά).
 */
const RULE_LED: Readonly<Record<string, RegExp>> = { '⨀': /^[O0oQ⨀]$/, '⯹': /^⯹$/ };
/** χαρακτήρες που η ανάγνωση κειμένου βγάζει πάνω σε ό,τι δεν ξέρει (ιδεογράμματα, κάνα, πλήρους πλάτους, �) */
const JUNK_RE = /^[⺀-鿿豈-﫿＀-￯�]+$/;
/** ανάγνωση που είναι σύμβολο και όχι κείμενο (καμία λέξη ή ψηφίο) */
const SYMBOLIC_RE = /^[^\p{L}\p{N}\s]+$/u;
/** ό,τι ο parser δέχεται μόνο πριν από κίνηση (`PREFIX_NAGS`): κολλητά μετά από κίνηση είναι λάθος ανάγνωση (το ⇄ ως «≤») */
const PREFIX_ONLY_RE = /^[⌓≤]$/;

export interface Site {
  /** μετά από κίνηση (σύμβολο αξιολόγησης), πριν από κίνηση (πρόθεμα), ή όποιο από τα δύο ταιριάζει */
  ctx: SymSite['ctx'];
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
  /** κολλητά σε γλύφο που διαβάστηκε «+»: μπορεί να είναι το μείον του +− ή −+ */
  pair?: boolean;
}

export interface Verdict {
  /** `write`: γράφεται το `text`· `same`: η ανάγνωση κειμένου λέει ήδη το ίδιο· `keep`: μένει ό,τι διαβάστηκε */
  action: 'write' | 'same' | 'keep';
  text: string;
  cls: string;
  p: number;
  /** γιατί (για την αναφορά): veto, kind, rule, ocr, low, junk, outside, place, agree, pair, shape, same */
  why: string;
}

/**
 * Η απόφαση για έναν γλύφο. `ocrCan`: αν η ανάγνωση κειμένου μπορεί να γράψει αυτό το κείμενο (το λεξικό της). Γράφει
 * μόνο όταν η πρώτη κλάση του μοντέλου (μετά το βέτο) είναι σύμβολο της θέσης, οι κανόνες σχήματος δεν διαφωνούν, η
 * σιγουριά φτάνει, και η ανάγνωση κειμένου είτε δεν έδωσε κάτι χρήσιμο, είτε έδωσε σύμβολο που δεν θα μπορούσε να είναι
 * αυτό (λείπει από το λεξικό της), είτε έδωσε μετά από κίνηση σύμβολο που μπαίνει μόνο πριν από κίνηση («e4≤»), είτε
 * έδωσε άλλο σύμβολο ενώ μοντέλο (πολύ σίγουρο) και κανόνες συμφωνούν («∓» ως «+»).
 * Μετά από κίνηση και δύο περιπτώσεις όπου το μοντέλο μόνο του δεν φτάνει: σύμβολο που οι κανόνες βλέπουν από τη δομή του
 * ενώ το μοντέλο λέει κάτι που του μοιάζει ή δεν ξέρει (`RULE_LED`), και παύλα που δεν διαβάστηκε κολλητά σε «+» (το
 * λεπτό μείον του −+, που η ανάγνωση κειμένου δεν βλέπει· μετρά η σιγουριά όλων των κλάσεων παύλας μαζί).
 */
export function decide(s: Site, ocrCan: (text: string) => boolean): Verdict {
  const pick = choose(s.top, s.w, s.h, s.ref);
  if (!pick) return { action: 'keep', text: '', cls: '', p: 0, why: 'veto' };
  const kind = glyphKind(pick.cls);
  const text = glyphText(pick.cls);
  const v = (action: Verdict['action'], why: string, t = text): Verdict => ({ action, text: t, cls: pick.cls, p: pick.p, why });
  const ocr = s.ocr.trim();
  const junk = !ocr || JUNK_RE.test(ocr);
  if (s.ctx !== 'prefix') {
    const led = s.rule ? own(RULE_LED, s.rule) : undefined;
    // (ο ⨀ διαβάζεται «0» ή «O»)
    if (s.rule && led && (led.test(pick.cls) || pick.p < P_UNSURE) && (junk || s.glued || s.ocrP < 0.5 || /^[O0o]$/.test(ocr))) return v('write', 'shape', glyphText(s.rule));
    if (s.pair && DASH_RE.test(pick.cls) && dashP(s) >= P_ALONE && junk) return v('write', 'pair', '−');
  }
  if (s.ctx === 'both' ? kind !== 'suffix' && kind !== 'prefix' : kind !== s.ctx) return v('keep', 'kind');
  if (ocr && fold(ocr) === fold(text)) return v('same', 'same');
  if (s.rule && fold(s.rule) !== fold(text)) return v('keep', 'rule');
  const need = s.rule ? P_AGREE : P_ALONE;
  if (pick.p < need) return v('keep', 'low');
  if (junk || s.glued || s.ocrP < 0.5) return v('write', 'junk');
  if (SYMBOLIC_RE.test(ocr) && !ocrCan(text)) return v('write', 'outside');
  if (s.ctx === 'suffix' && PREFIX_ONLY_RE.test(ocr)) return v('write', 'place');
  if (s.rule && pick.p >= P_ALONE && SYMBOLIC_RE.test(ocr)) return v('write', 'agree');
  return v('keep', 'ocr');
}

/** οικογένειες χαρακτήρων που το τέντωμα σε 32×32 κάνει ίδιους (κεφαλαία/πεζά, l I 1 |, O 0, παύλες) */
const PROBE_FOLD: Readonly<Record<string, string>> = { I: 'l', '1': 'l', '|': 'l', '0': 'o', O: 'o', '–': '-', '—': '-', '−': '-', '’': "'", '‘': "'" };

/** Αν η κλάση του μοντέλου λέει το ίδιο με έναν χαρακτήρα της ανάγνωσης κειμένου (έλεγχος γραμματοσειράς της σελίδας). */
export function sameReading(cls: string, ch: string): boolean {
  const f = (s: string) => [...s].map((c) => own(PROBE_FOLD, c) ?? c.toLowerCase()).join('');
  return cls !== '' && f(cls) === f(ch);
}

// ---------------------------------------------------------------------------
// μία σελίδα

/** Το μοντέλο, όπως το τρέχει ο αναγνώστης (`ppocr-worker.ts`) ή μια δοκιμή. */
export interface GlyphModel {
  classes: readonly string[];
  temperature: number;
  /** τα logits [n, κλάσεις] για n εικόνες εισόδου (`glyphTensor`) στη σειρά */
  run(data: Float32Array, n: number): Promise<Float32Array>;
}

/** Τι έκανε το μοντέλο σε σελίδες ή σε ένα βιβλίο. */
export interface GlyphStats {
  pages: number;
  /** σελίδες όπου ο έλεγχος γραμματοσειράς απέτυχε (εκεί δεν γράφτηκε τίποτα), και όπου το μοντέλο απέτυχε */
  untrusted: number;
  errors: number;
  sites: number;
  probes: number;
  agree: number;
  /** `${action}:${why}` της `decide` → πόσες φορές */
  verdicts: Record<string, number>;
  /** σύμβολα που γράφτηκαν */
  written: Record<string, number>;
  /** το μοντέλο δεν φόρτωσε (στο βιβλίο) */
  error?: string;
}

export const noGlyphStats = (): GlyphStats => ({ pages: 0, untrusted: 0, errors: 0, sites: 0, probes: 0, agree: 0, verdicts: {}, written: {} });

const bump = (r: Record<string, number>, k: string, n = 1) => {
  r[k] = (own(r, k) ?? 0) + n;
};

/** Προσθέτει τα `b` στα `a` (σελίδα σε βιβλίο) και επιστρέφει τα `a`. */
export function addGlyphStats(a: GlyphStats, b: GlyphStats): GlyphStats {
  for (const k of ['pages', 'untrusted', 'errors', 'sites', 'probes', 'agree'] as const) a[k] += b[k];
  for (const [k, n] of Object.entries(b.verdicts)) bump(a.verdicts, k, n);
  for (const [k, n] of Object.entries(b.written)) bump(a.written, k, n);
  return a;
}

/** πόσα σύμβολα γράφτηκαν */
export const glyphsWritten = (s: GlyphStats): number => Object.values(s.written).reduce((a, b) => a + b, 0);

/**
 * Για τα στατιστικά του βιβλίου (`BookStats`), μόνο όσα έχουν κάτι να πουν: πόσα σύμβολα γράφτηκαν, αν το μοντέλο δεν
 * φορτώθηκε (το σφάλμα: ο αναγνώστης δούλεψε χωρίς αυτό) και σε πόσες σελίδες δεν επιβεβαιώθηκε η γραμματοσειρά.
 */
export function glyphBookStats(s: GlyphStats): { glyphSymbols?: number; glyphError?: string; glyphUntrusted?: number } {
  const written = glyphsWritten(s);
  return {
    ...(written ? { glyphSymbols: written } : {}),
    ...(s.error ? { glyphError: s.error.replace(/^error:\s*/, '') } : {}),
    ...(s.untrusted ? { glyphUntrusted: s.untrusted } : {}),
  };
}

/** γλύφοι ανά κλήση του μοντέλου */
const BATCH = 256;
/** έλεγχος γραμματοσειράς: δοκιμές ανά σελίδα, πόσες χρειάζονται για να κριθεί (λιγότερες: δεν γράφει), η συμφωνία που αρκεί */
const PROBES = 8;
const PROBES_MIN = 4;
const PROBES_AGREE = 0.75;
/** η γνώμη των κανόνων σχήματος (`symbolOf`) που μετρά: ό,τι αναγνωρίζουν από συγκεκριμένη δομή (όχι τα ↑ ↓ ←, που είναι χαλαρά) */
const RULE_TEXT: Readonly<Record<string, string>> = { '±': '±', '∓': '∓', '⩲': '⩲', '⩱': '⩱', '=': '=', '+': '+', '□': '□', '→': '→', '⇄': '⇄', '©': '=/∞', '⯹': '⯹', '⨀': '⨀' };

/** Η γνώμη των κανόνων σχήματος για έναν γλύφο (`b`, όρια μέσα, στο απόκομμα `c`), σε εικόνα ως 48 pixel. */
function ruleOf(c: Gray, b: Box): string | null {
  const x0 = Math.max(0, b.x0 - 1);
  const y0 = Math.max(0, b.y0 - 1);
  const w = Math.min(c.w - 1, b.x1 + 1) - x0 + 1;
  const h = Math.min(c.h - 1, b.y1 + 1) - y0 + 1;
  if (w < 1 || h < 1) return null;
  let img: Gray = { w, h, px: new Uint8Array(w * h) };
  for (let y = 0; y < h; y++) img.px.set(c.px.subarray((y0 + y) * c.w + x0, (y0 + y) * c.w + x0 + w), y * w);
  const k = 48 / Math.max(w, h);
  if (k < 1) img = resize(img, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  const r = symbolOf(img);
  return r === null ? null : (own(RULE_TEXT, r) ?? null);
}

/**
 * Τα σύμβολα αξιολόγησης μιας σελίδας (`page`: οι γραμμές της με το απόκομμά τους). Πρώτα ο έλεγχος γραμματοσειράς: σε
 * γράμματα που το μοντέλο ανάγνωσης διάβασε σίγουρα (όχι στις θέσεις συμβόλων), αν το μοντέλο συμβόλων συμφωνεί σε
 * λιγότερα από τα 3/4, η γραμματοσειρά της σελίδας του είναι ξένη και δεν γράφει τίποτα· ούτε όταν τα γράμματα αυτά
 * είναι λιγότερα από 4 και η γραμματοσειρά δεν μπορεί να κριθεί. Μετά, σε κάθε θέση συμβόλου (`symbolSites`), η
 * απόφαση (`decide`) με τη γνώμη του μοντέλου, του βέτο και των κανόνων σχήματος· ό,τι γράφεται μπαίνει στο `syms` της
 * γραμμής. Μία κλήση του μοντέλου ανά 256 γλύφους. `ocrCan`: όπως στην `decide`· `write` false: μόνο μετρά.
 */
export async function readSymbols(page: ReadonlyArray<{ l: PLine; c: Gray }>, model: GlyphModel, ocrCan: (text: string) => boolean, write = true): Promise<GlyphStats> {
  const st = noGlyphStats();
  st.pages = 1;
  type Job = { li: number; b: Box };
  const sites: Array<Job & { site: SymSite }> = [];
  const all: Array<Job & { ch: string }> = [];
  page.forEach(({ l }, li) => {
    const found = symbolSites(l);
    for (const site of found) sites.push({ li, b: l.glyphs[site.g], site });
    // (όχι γλύφος που είναι και θέση συμβόλου: εκεί το μοντέλο διαβάζει, σωστά, άλλο από το «2» του «Rf52»)
    const taken = new Set(found.map((x) => x.g));
    for (const p of probeGlyphs(l)) if (!taken.has(p.g)) all.push({ li, b: l.glyphs[p.g], ch: p.ch });
  });
  if (!sites.length) return st;
  // (οι δοκιμές απλωμένες σε όλη τη σελίδα)
  const step = Math.max(1, all.length / PROBES);
  const probes = Array.from({ length: Math.min(PROBES, all.length) }, (_, i) => all[Math.floor(i * step)]);
  const jobs: Job[] = [...probes, ...sites];
  const n = model.classes.length;
  const side = GLYPH_SIDE * GLYPH_SIDE;
  const tops: Guess[][] = [];
  for (let i0 = 0; i0 < jobs.length; i0 += BATCH) {
    const part = jobs.slice(i0, i0 + BATCH);
    const data = new Float32Array(part.length * side);
    part.forEach((j, i) => glyphTensor(page[j.li].c, j.b, data, i * side));
    const logits = await model.run(data, part.length);
    if (logits.length !== part.length * n) throw new Error(`Μοντέλο συμβόλων: ${logits.length} τιμές αντί για ${part.length * n}`);
    for (let i = 0; i < part.length; i++) tops.push(topGuesses(glyphProbs(logits, i, n, model.temperature), model.classes));
  }
  const bands: Array<[number, number]> = [];
  for (const { l } of page) for (const g of l.glyphs) bands.push([l.box.y0 + g.y0, l.box.y0 + g.y1]);
  const ref = refHeight(bands);
  const dims = (b: Box) => ({ w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1 });
  probes.forEach((p, i) => {
    const { w, h } = dims(p.b);
    if (sameReading(choose(tops[i], w, h, ref)?.cls ?? '', p.ch)) st.agree++;
  });
  st.probes = probes.length;
  const trusted = st.probes >= PROBES_MIN && st.agree >= PROBES_AGREE * st.probes;
  if (!trusted) st.untrusted = 1;
  st.sites = sites.length;
  sites.forEach(({ li, b, site }, i) => {
    const { w, h } = dims(b);
    const v = decide({ ctx: site.ctx, top: tops[probes.length + i], w, h, ref, ocr: site.ocr, ocrP: site.ocrP, glued: site.glued, rule: ruleOf(page[li].c, b), pair: site.pair }, ocrCan);
    bump(st.verdicts, `${v.action}:${v.why}`);
    if (v.action !== 'write' || !write || !trusted) return;
    bump(st.written, v.text);
    const l = page[li].l;
    (l.syms ??= []).push({ g: site.g, s: v.text, ...(glyphKind(v.cls) === 'prefix' ? { pre: true } : {}) });
  });
  return st;
}
