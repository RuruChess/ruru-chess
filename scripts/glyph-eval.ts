// Μέτρηση A/B του μοντέλου συμβόλων (`glyphnet.ts`) σε ψηφιακό βιβλίο:
//   node scripts/glyph-eval.ts <βιβλίο.pdf> [από-έως] [--truth]
//
// Το βιβλίο διαβάζεται τρεις φορές: από το κείμενο του PDF (η αλήθεια) και δύο φορές από την εικόνα των σελίδων του, σαν
// σκαναρισμένο («ψηφιακό δίδυμο», `asScan`), χωρίς το μοντέλο (A) και με αυτό (B). Οι κινήσεις ταιριάζουν ανά θέση και
// κίνηση (όχι ανά παρτίδα) και για κάθε NAG τυπώνονται ακρίβεια (P), ανάκληση (R) και F1 στις κινήσεις που διάβασαν και η
// αλήθεια και η ανάγνωση. Μόνο αριθμοί: τίποτα από το κείμενο του βιβλίου. Το μοντέλο είναι στον φάκελο του
// `KNIGHTBASE_GLYPHS_DIR` ή όπου το βρίσκει το `findPpocr` (βλ. `findGlyphs`). `--truth`: μόνο η αλήθεια, χωρίς OCR (πόσα
// σύμβολα έχει το βιβλίο).
import type { Game } from '../src/core/game.ts';
import { nagSymbol } from '../src/core/nag.ts';
import { glyphsWritten } from '../src/server/books/glyphnet.ts';
import { readPdfBook, type PdfBook, type ReadOptions } from '../src/server/books/pdf.ts';
import { parseWithBoards } from '../src/server/books/pieces.ts';
import { findPpocr, type PpPack } from '../src/server/books/ppocr.ts';

const SPAN_RE = /^(\d+)-(\d+)$/;
const args = process.argv.slice(2);
const arg = args.find((a) => !a.startsWith('--') && !SPAN_RE.test(a));
const span = args.map((a) => SPAN_RE.exec(a)).find((m) => m !== null);
if (!arg) {
  console.error('χρήση: node scripts/glyph-eval.ts <βιβλίο.pdf> [από-έως] [--truth]');
  process.exit(2);
}
const file = arg;
const range: [number, number] | undefined = span ? [Number(span[1]), Number(span[2])] : undefined;

/** Μια ανάγνωση: πόσες φορές βρέθηκε κάθε κίνηση (η θέση πριν από αυτήν και το SAN) και κάθε NAG σε κίνηση. */
interface Reading {
  book: PdfBook;
  secs: number;
  moves: Map<string, number>;
  nags: Map<string, number>;
}

const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

function collect(games: Game[]): Pick<Reading, 'moves' | 'nags'> {
  const moves = new Map<string, number>();
  const nags = new Map<string, number>();
  for (const g of games) {
    const stack = [...g.root.children];
    for (let n = stack.pop(); n; n = stack.pop()) {
      stack.push(...n.children);
      // (χωρίς τους μετρητές του FEN: ένα απόσπασμα από διάγραμμα μπορεί να αριθμεί αλλιώς τις κινήσεις)
      const k = `${n.parent!.fen.split(' ').slice(0, 4).join(' ')} ${n.san}`;
      bump(moves, k);
      for (const x of new Set(n.nags)) bump(nags, `${k}\t${x}`);
    }
  }
  return { moves, nags };
}

async function read(label: string, opts: ReadOptions): Promise<Reading> {
  const t0 = performance.now();
  let shown = false;
  const book = await readPdfBook(file, {
    range,
    vlm: null,
    onOcr: (done, total) => {
      if (!process.stderr.isTTY && done < total) return;
      shown = true;
      process.stderr.write(`\r${label}: ${done}/${total} σελίδες`);
    },
    ...opts,
  });
  if (shown) process.stderr.write('\n');
  const res = parseWithBoards(book.paragraphs, book.boards, { title: label, author: '' });
  return { book, secs: (performance.now() - t0) / 1000, ...collect(res.games) };
}

/** Οι ομάδες της μέτρησης: ποιότητα της κίνησης, αξιολόγηση της θέσης και τα υπόλοιπα σύμβολα του Informator. */
const QUALITY = new Set([1, 2, 3, 4, 5, 6]);
const EVALUATION = new Set([10, 13, 14, 15, 16, 17, 18, 19, 44, 45]);
const GROUPS: Array<[string, (x: number) => boolean]> = [
  ['ποιότητα', (x) => QUALITY.has(x)],
  ['αξιολόγηση', (x) => EVALUATION.has(x)],
  ['άλλα', (x) => !QUALITY.has(x) && !EVALUATION.has(x)],
  ['όλα', () => true],
];

interface Score {
  tp: number;
  fp: number;
  fn: number;
  /** NAG της αλήθειας σε κινήσεις που η ανάγνωση δεν βρήκε (δεν μετρούν στα P/R) */
  lost: number;
}

/** Τα NAG της ανάγνωσης `r` που περνούν το `want`, απέναντι στην αλήθεια `t`, στις κινήσεις που διάβασαν και οι δύο. */
function score(t: Reading, r: Reading, want: (x: number) => boolean): Score {
  const s: Score = { tp: 0, fp: 0, fn: 0, lost: 0 };
  for (const key of new Set([...t.nags.keys(), ...r.nags.keys()])) {
    const tab = key.indexOf('\t');
    if (!want(Number(key.slice(tab + 1)))) continue;
    const k = key.slice(0, tab);
    const both = Math.min(t.moves.get(k) ?? 0, r.moves.get(k) ?? 0);
    const tn = t.nags.get(key) ?? 0;
    const tm = Math.min(tn, both);
    const rm = Math.min(r.nags.get(key) ?? 0, both);
    const tp = Math.min(tm, rm);
    s.tp += tp;
    s.fn += tm - tp;
    s.fp += rm - tp;
    s.lost += tn - tm;
  }
  return s;
}

const f1 = (s: Score) => (s.tp + s.fp + s.fn ? (2 * s.tp) / (2 * s.tp + s.fp + s.fn) : NaN);
const num = (x: number, w = 5) => (Number.isNaN(x) ? '–' : x.toFixed(2)).padStart(w);
const cols = (s: Score) =>
  `${[s.tp, s.fp, s.fn].map((n) => String(n).padStart(5)).join('')}${num(s.tp / (s.tp + s.fp))}${num(s.tp / (s.tp + s.fn))}${num(f1(s))}`;
const delta = (a: Score, b: Score) => {
  const d = f1(b) - f1(a);
  return Number.isNaN(d) ? '' : `${d >= 0 ? '+' : ''}${d.toFixed(2)}`.padStart(7);
};

/** Πόσες κινήσεις της αλήθειας βρήκε η ανάγνωση, ανά είδος (κομμάτι, πιόνι, ροκέ), και πόσες δικές της δεν είναι εκεί. */
function moveRecall(t: Reading, r: Reading) {
  const kinds = new Map<string, { all: number; hit: number }>();
  for (const [k, n] of t.moves) {
    const san = k.slice(k.lastIndexOf(' ') + 1);
    const kind = san.startsWith('O-O') ? 'ροκέ' : /^[KQRBN]/.test(san) ? 'κομμάτι' : 'πιόνι';
    const e = kinds.get(kind) ?? { all: 0, hit: 0 };
    e.all += n;
    e.hit += Math.min(n, r.moves.get(k) ?? 0);
    kinds.set(kind, e);
  }
  let extra = 0;
  for (const [k, n] of r.moves) extra += Math.max(0, n - (t.moves.get(k) ?? 0));
  return { kinds, extra };
}

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : '–');
const nagsOf = (r: Reading) => {
  const by = new Map<number, number>();
  for (const [key, n] of r.nags) {
    const x = Number(key.slice(key.indexOf('\t') + 1));
    by.set(x, (by.get(x) ?? 0) + n);
  }
  return by;
};
const label = (x: number) => `${String(x).padStart(4)} ${(nagSymbol(x) || '?').padEnd(5)}`;

const where = range ? `σελίδες ${range[0]}–${range[1]}` : 'όλο το βιβλίο';
// (με τα διαγράμματα-εικόνες και στις σελίδες με κείμενο, όπως η ανάγνωση από την εικόνα: αλλιώς τα αποσπάσματα που
// ξεκινούν από διάγραμμα λείπουν από την αλήθεια και τα σύμβολά τους δεν μετρούν)
const truth = await read('αλήθεια', { ppocr: null, pictures: true });
const tNags = nagsOf(truth);
console.log(
  `αλήθεια (${where}): ${sum(truth.moves)} κινήσεις, ${sum(truth.nags)} NAG · ${truth.secs.toFixed(0)} s` +
    (truth.book.ocrPages ? ` · προσοχή: ${truth.book.ocrPages} σελίδες με OCR, όχι κείμενο του PDF` : ''),
);
if (args.includes('--truth')) {
  for (const [x, n] of [...tNags].sort((p, q) => q[1] - p[1] || p[0] - q[0])) console.log(`${label(x)}${String(n).padStart(6)}`);
  for (const [name, want] of GROUPS) console.log(`${name.padEnd(12)}${String([...tNags].filter(([x]) => want(x)).reduce((a, [, n]) => a + n, 0)).padStart(6)}`);
  process.exit(0);
}

const pack = findPpocr();
if (!pack?.glyphs) {
  console.error(
    pack
      ? 'Δεν βρέθηκε το μοντέλο συμβόλων: KNIGHTBASE_GLYPHS_DIR=<φάκελος με chess-glyphs.onnx και chess-glyphs.json>'
      : 'Δεν βρέθηκε ο αναγνώστης σελίδων (PP-OCR).',
  );
  process.exit(1);
}
const plain: PpPack = { ...pack };
delete plain.glyphs;
const a = await read('A', { asScan: true, ppocr: plain });
const b = await read('B', { asScan: true, ppocr: { ...pack, glyphs: { ...pack.glyphs, mode: 'on' } } });

for (const [name, r] of [['A χωρίς μοντέλο', a], ['B με μοντέλο', b]] as const) {
  const { kinds, extra } = moveRecall(truth, r);
  const all = [...kinds.values()].reduce((s, e) => ({ all: s.all + e.all, hit: s.hit + e.hit }), { all: 0, hit: 0 });
  const parts = [...kinds].map(([k, e]) => `${k} ${pct(e.hit, e.all)}`).join(', ');
  console.log(`${name}: κινήσεις ${all.hit}/${all.all} (${pct(all.hit, all.all)}; ${parts}), ${extra} όχι στην αλήθεια · ${r.secs.toFixed(0)} s`);
}
const g = b.book.glyphs;
if (g) {
  const list = (r: Record<string, number>) =>
    Object.entries(r)
      .sort((p, q) => q[1] - p[1])
      .map(([k, n]) => `${k} ${n}`)
      .join(', ');
  console.log(
    `μοντέλο: ${g.pages} σελίδες (${g.untrusted} αναξιόπιστες, ${g.errors} σφάλματα), ${g.sites} θέσεις, ` +
      `δείγματα ${g.agree}/${g.probes} σύμφωνα, ${glyphsWritten(g)} σύμβολα γράφτηκαν${g.error ? ` · ${g.error}` : ''}`,
  );
  console.log(`  αποφάσεις: ${list(g.verdicts)}`);
  console.log(`  γράφτηκαν: ${list(g.written)}`);
}

console.log(`\n NAG σύμβ.  αλήθ. │ A   TP   FP   FN    P    R   F1 │ B   TP   FP   FN    P    R   F1 │    ΔF1`);
const every = new Set([...tNags.keys(), ...nagsOf(a).keys(), ...nagsOf(b).keys()]);
const row = (head: string, n: number, want: (x: number) => boolean) => {
  const sa = score(truth, a, want);
  const sb = score(truth, b, want);
  console.log(`${head}${String(n).padStart(6)} │  ${cols(sa)} │  ${cols(sb)} │${delta(sa, sb)}`);
};
for (const x of [...every].sort((p, q) => (tNags.get(q) ?? 0) - (tNags.get(p) ?? 0) || p - q)) row(label(x), tNags.get(x) ?? 0, (y) => y === x);
console.log('');
for (const [name, want] of GROUPS) row(name.padEnd(10), [...tNags].filter(([x]) => want(x)).reduce((s, [, n]) => s + n, 0), want);
const lost = (r: Reading) => score(truth, r, () => true).lost;
console.log(`\nNAG της αλήθειας σε κινήσεις που δεν διαβάστηκαν: A ${lost(a)}, B ${lost(b)}`);
