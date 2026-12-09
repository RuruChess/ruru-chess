// Σύμβολα αξιολόγησης με το μοντέλο συμβόλων (`glyphnet.ts`) σε σελίδες από την εικόνα τους: πού ψάχνει
// (`symbolSites`), πώς γράφεται ό,τι βρίσκει στο κείμενο της γραμμής, και η απόφαση σε μία σελίδα με ψεύτικο μοντέλο.
// Συνθετικές γραμμές όπως στο figurines.test.ts: οι «χαρακτήρες του μοντέλου ανάγνωσης» δίνονται με το χέρι.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tokenize } from '../src/core/bookparse.ts';
import { analyseLine, figChar, lineText, lineWords, probeGlyphs, symbolSites, withoutSymbols, type Cand, type PLine, type PSym, type RecChar } from '../src/server/books/figurines.ts';
import { glyphBookStats, noGlyphStats, readSymbols, type GlyphModel } from '../src/server/books/glyphnet.ts';
import { findGlyphs, findPpocr, PpOcr } from '../src/server/books/ppocr.ts';
import { appLocalDir } from '../src/server/rename.ts';
import type { Gray } from '../src/server/books/vision.ts';

const H = 48;
const BASE = 37; // γραμμή βάσης
const LAG = (0.35 * 8 * H) / 48; // όσο δεξιότερα δίνει το μοντέλο ανάγνωσης κάθε χαρακτήρα
const BOX = { x0: 100, y0: 200 };

/** γράμμα (κούφιο πλαίσιο), τελεία, σύμβολο (γεμάτο τετράγωνο), έντονη μπάρα («!», «?», «(»), λεπτή παύλα (το μείον) */
type Kind = 'tall' | 'dot' | 'sym' | 'bar' | 'dash';
const SIZE: Record<Kind, [number, number]> = { tall: [12, 28], dot: [4, 4], sym: [20, 20], bar: [6, 28], dash: [16, 3] };

/** [σχήμα, κενό στο μελάνι πριν από αυτό, ό,τι διάβασε πάνω του η ανάγνωση ('' τίποτα), σιγουριά] ή ' ' (κενό της ανάγνωσης) */
type Spec = [Kind, number, string?, number?] | ' ';

/** Μία γραμμή από σχήματα, με τους χαρακτήρες της ανάγνωσης στο κέντρο του καθενός. */
function line(spec: Spec[]): { l: PLine; c: Gray; cands: Cand[] } {
  const items = spec.filter((s) => s !== ' ');
  const w = items.reduce((s, [k, gap]) => s + gap + SIZE[k][0], 0) + 6;
  const c: Gray = { w, h: H, px: new Uint8Array(w * H).fill(255) };
  const chars: RecChar[] = [];
  let x = 0;
  let lastX = 0;
  for (const s of spec) {
    if (s === ' ') {
      chars.push({ ch: ' ', x: lastX + 6 / w, p: 0.99 });
      continue;
    }
    const [k, gap, text = '', p = 0.99] = s;
    x += gap;
    const [gw, gh] = SIZE[k];
    const top = BASE - gh + 1;
    for (let dy = 0; dy < gh; dy++)
      for (let dx = 0; dx < gw; dx++) {
        const ink = k === 'tall' ? dx < 3 || dx >= gw - 3 || dy < 3 || dy >= gh - 3 : true;
        if (ink) c.px[(top + dy) * w + x + dx] = 0;
      }
    [...text].forEach((ch, j) => {
      lastX = (x + (gw - 1) / 2 + LAG + 2 * j) / w;
      chars.push({ ch, x: lastX, p });
    });
    x += gw;
  }
  const { l, cands } = analyseLine(c, chars, { ...BOX, x1: BOX.x0 + w, y1: BOX.y0 + H }, 44, 1, 0);
  return { l, c, cands };
}

/** γράμματα και ψηφία ως γλύφοι της γραμμής: «Nf3» → τρία κούφια πλαίσια, κολλητά */
const word = (text: string, gap = 16): Spec[] => [...text].map((ch, i): Spec => (ch === '.' ? ['dot', 3, '.'] : ['tall', i ? 3 : gap, ch]));

const sites = (l: PLine) => symbolSites(l).map((s) => `${s.g}:${s.ctx}:${s.ocr}${s.glued ? ':glued' : ''}${s.pair ? ':pair' : ''}`);
const withSyms = (l: PLine, syms: PSym[]): PLine => ({ ...l, syms });
const moves = (text: string) => tokenize([{ text, main: false }]).flatMap((t) => (t.k === 'move' ? [`${t.pre ?? ''}${t.san}:${t.nags}`] : []));

// «1.Nf3± d5»: 0 '1', 1 '.', 2 'N', 3 'f', 4 '3', 5 σύμβολο, 6 'd', 7 '5'
const NF3 = (sym: Spec, spaced = false): Spec[] => [...word('1.Nf3', 4), ...(spaced ? [' ' as const] : []), sym, ...(spaced ? [] : [' ' as const]), ...word('d5', spaced ? 12 : 16)];
// «1.Qf3!−+ Kh1» με το λεπτό μείον χωρίς χαρακτήρα: 0 '1', 1 '.', 2 'Q', 3 'f', 4 '3', 5 '!', 6 μείον, 7 '+', 8 'K', 9 'h', 10 '1'
const MINUS: Spec[] = [...word('1.Qf3', 4), ['bar', 3, '!'], ['dash', 3, ''], ['sym', 3, '+'], ' ', ...word('Kh1')];
// «15.Nd2? ⌓ 15.Nf3»: 0 'N', 1 'd', 2 '2', 3 '?', 4 ⌓, 5 '1', 6 '5', 7 '.', 8 'N', 9 'f', 10 '3'
const BETTER: Spec[] = [...word('Nd2', 4), ['bar', 3, '?'], ' ', ['sym', 12, ''], ...word('15.Nf3', 12)];

describe('σύμβολα αξιολόγησης: πού ψάχνει το μοντέλο', () => {
  it('γλύφος που δεν διαβάστηκε μετά από κίνηση, κολλητά ή μετά από κενό', () => {
    expect(sites(line(NF3(['sym', 3, ''])).l)).toEqual(['5:suffix:']);
    // (ανάμεσα σε δύο κινήσεις, «1.Nf3 ± d5»: και πρόθεμα της δεύτερης· το είδος το λέει το μοντέλο)
    expect(sites(line(NF3(['sym', 12, ''], true)).l)).toEqual(['5:both:']);
  });

  it('ό,τι διάβασε η ανάγνωση πάνω στο σύμβολο: ιδεόγραμμα, σύμβολο, ψηφίο κολλημένο στο τετράγωνο', () => {
    expect(sites(line(NF3(['sym', 3, '土', 0.7])).l)).toEqual(['5:suffix:土']);
    expect(sites(line(NF3(['sym', 3, '±', 0.95])).l)).toEqual(['5:suffix:±']);
    // «Rf52 White»: το σύμβολο διαβάστηκε «2»
    const rf52 = line([...word('Rf52', 4), ' ', ...word('White')]).l;
    expect(sites(rf52)).toEqual(['3:suffix:2:glued']);
    // όχι ο αριθμός της επόμενης κίνησης («c52.Nf3»), ούτε λέξη μετά την κίνηση
    expect(sites(line(word('c52.Nf3', 4)).l)).toEqual([]);
    expect(sites(line([...word('Nf3', 4), ' ', ...word('and')]).l)).toEqual([]);
    expect(sites(line([...word('1.e4', 4), ' ', ...word('e5'), ' ', ...word('2.Nf3')]).l)).toEqual([]);
  });

  it('γλύφος κολλητά σε «+» (χωρίς κενό): μπορεί να είναι το μείον του −+ ή +−', () => {
    expect(sites(line(MINUS).l)).toEqual(['5:suffix:!', '6:suffix::pair', '7:suffix:+']);
    expect(sites(line([...word('Nf3', 4), ['sym', 3, '+'], ['dash', 3, '']]).l)).toEqual(['3:suffix:+', '4:suffix::pair']);
    // (με κενό ανάμεσα, όχι)
    expect(sites(line([...word('Nf3', 4), ['sym', 3, '+'], ' ', ['dash', 9, '']]).l)).toEqual(['3:suffix:+', '4:suffix:']);
  });

  it('πρόθεμα πριν από κίνηση ή τον αριθμό της· ανάμεσα σε δύο κινήσεις και τα δύο', () => {
    expect(sites(line(BETTER).l)).toEqual(['3:suffix:?', '4:both:']);
    // «(⌓15.Nf3»: κολλητά, μετά από παρένθεση
    expect(sites(line([['bar', 4, '('], ['sym', 2, ''], ...word('15.Nf3', 3)]).l)).toEqual(['1:prefix:']);
    // «∆♘g5»: το «∆» πριν από το σύμβολο του κομματιού· και γλύφος χωρίς χαρακτήρα στην αρχή της κίνησης («∆e4» ή
    // «♘e4»: πρόθεμα ή κομμάτι, το λέει το μοντέλο)
    expect(sites(line([['sym', 4, ''], ['sym', 3, ''], ...word('g5', 3)]).l)).toEqual(['1:prefix:', '0:prefix:']);
    expect(sites(line([['sym', 4, ''], ...word('e4', 3)]).l)).toEqual(['0:prefix:']);
    // («12.♘f3»: το σύμβολο μετά τον αριθμό είναι κομμάτι)
    expect(sites(line([...word('12.', 4), ['sym', 3, ''], ...word('f3', 3)]).l)).toEqual([]);
  });
});

describe('σύμβολα αξιολόγησης στο κείμενο της γραμμής', () => {
  it('κολλά στην κίνηση, με κενό μετά· οι χαρακτήρες της ανάγνωσης πάνω του φεύγουν', () => {
    expect(lineText(withSyms(line(NF3(['sym', 3, ''])).l, [{ g: 5, s: '⩲' }]))).toBe('1.Nf3⩲ d5');
    expect(lineText(withSyms(line(NF3(['sym', 12, ''], true)).l, [{ g: 5, s: '±' }]))).toBe('1.Nf3± d5');
    expect(lineText(withSyms(line([...word('Rf52', 4), ' ', ...word('White')]).l, [{ g: 3, s: '±' }]))).toBe('Rf5± White');
    // η ανάγνωση δεν έγραψε το κενό μετά το σύμβολο
    expect(lineText(withSyms(line([...word('1.Nf3', 4), ['sym', 3, ''], ...word('d5', 3)]).l, [{ g: 5, s: '∞' }]))).toBe('1.Nf3∞ d5');
    // δύο γλύφοι: «!!»
    const bangs = line([...word('e4', 4), ['bar', 3, ''], ['bar', 3, '']]).l;
    expect(lineText(withSyms(bangs, [{ g: 2, s: '!' }, { g: 3, s: '!' }]))).toBe('e4!!');
  });

  it('«O-O∓→»: άλλο σύμβολο κολλητά μετά από γραμμένο σύμβολο μένει στη λέξη της κίνησης', () => {
    // 0 'O', 1 '-', 2 'O', 3 σύμβολο (διαβάστηκε «+»), 4 '→', 5.. 'Black'
    const l = withSyms(line([...word('O-O', 4), ['sym', 3, '+'], ['sym', 3, '→'], ' ', ...word('Black')]).l, [{ g: 3, s: '∓' }]);
    expect(lineText(l)).toBe('O-O∓→ Black');
    expect(lineWords(l).map((w) => w.text)).toEqual(['O-O∓→', 'Black']);
    // (λέξη ή παρένθεση μετά το σύμβολο: κενό, όπως πριν)
    expect(lineText(withSyms(line([...word('Nf3', 4), ['sym', 3, ''], ['bar', 3, '(']]).l, [{ g: 3, s: '±' }]))).toBe('Nf3± (');
  });

  it('πρόθεμα: αρχίζει λέξη, και ο αναλυτής το δένει με την κίνηση που ακολουθεί', () => {
    const better = lineText(withSyms(line(BETTER).l, [{ g: 4, s: '⌓', pre: true }]));
    expect(better).toBe('Nd2? ⌓ 15.Nf3');
    expect(moves(better)).toEqual(['Nd2:?', '⌓Nf3:']);
    const glued = lineText(withSyms(line([['bar', 4, '('], ['sym', 2, ''], ...word('15.Nf3', 3)]).l, [{ g: 1, s: '⌓', pre: true }]));
    expect(glued).toBe('(⌓ 15.Nf3');
    expect(moves(`${glued})`)).toEqual(['⌓Nf3:']);
  });

  it('σύμβολο κομματιού στον ίδιο γλύφο: κερδίζει το κομμάτι', () => {
    const { l } = line([['sym', 4, ''], ...word('f3', 3)]);
    expect(lineText(withSyms(l, [{ g: 0, s: '∆', pre: true }]), new Map([[0, figChar(0)]]))).toBe(`${figChar(0)}f3`);
  });

  it('λέξεις: το σύμβολο ανήκει στη λέξη της κίνησης αλλά δεν μετρά στο πάχος των γραμμάτων', () => {
    // «e4!!» με τα θαυμαστικά διαβασμένα «11» (έντονες μπάρες, διπλάσιο πάχος από τα γράμματα)
    const { l } = line([...word('e4', 4), ['bar', 3, '1', 0.4], ['bar', 3, '1', 0.4]]);
    const before = lineWords(l);
    const after = lineWords(withSyms(l, [{ g: 2, s: '!' }, { g: 3, s: '!' }]));
    expect(before.map((w) => w.text)).toEqual(['e411']);
    expect(after.map((w) => w.text)).toEqual(['e4!!']);
    expect(after[0].x1).toBe(before[0].x1);
    expect(before[0].sw).toBeGreaterThan(4);
    expect(after[0].sw).toBeLessThan(4);
  });
});

describe('μοντέλο συμβόλων σε μία σελίδα (ψεύτικο μοντέλο)', () => {
  const CLASSES = [...new Set(['x', ...'abcdefghinrtKNQRW0123456789', '?', '!', '+', '—', '⩲', '±', '⌓', 'Δ', '♘'])];
  /** για κάθε εικόνα, με τη σειρά, μία κλάση με μεγάλη σιγουριά (πρώτα οι δοκιμές γραμματοσειράς, μετά οι θέσεις) */
  const model = (answers: string[]): GlyphModel => {
    let i = 0;
    return {
      classes: CLASSES,
      temperature: 1,
      run: async (_data, n) => {
        const out = new Float32Array(n * CLASSES.length);
        for (let r = 0; r < n; r++) out[r * CLASSES.length + Math.max(0, CLASSES.indexOf(answers[i++] ?? 'x'))] = 12;
        return out;
      },
    };
  };
  /** οι δοκιμές της γραμμής (ως 8: όλες, έξω από τις θέσεις συμβόλων) με τη σωστή απάντηση, ή με λάθος */
  const probes = (l: PLine, right = true) => {
    const taken = new Set(symbolSites(l).map((s) => s.g));
    return probeGlyphs(l)
      .filter((p) => !taken.has(p.g))
      .map((p) => (right ? p.ch : 'x'));
  };
  const all = () => true;

  it('γράφει το σύμβολο που το μοντέλο ξέρει με σιγουριά εκεί όπου η ανάγνωση δεν διάβασε τίποτα', async () => {
    const { l, c } = line(NF3(['sym', 3, '']));
    const st = await readSymbols([{ l, c }], model([...probes(l), '⩲']), all);
    expect(st).toMatchObject({ pages: 1, sites: 1, probes: 6, agree: 6, untrusted: 0, verdicts: { 'write:junk': 1 }, written: { '⩲': 1 } });
    expect(l.syms).toEqual([{ g: 5, s: '⩲' }]);
    expect(lineText(l)).toBe('1.Nf3⩲ d5');
  });

  it('«Qf3!−+»: το λεπτό μείον που η ανάγνωση δεν είδε γράφεται «−» δίπλα στο «+»', async () => {
    const { l, c } = line(MINUS);
    const st = await readSymbols([{ l, c }], model([...probes(l), '!', '—', '+']), all);
    expect(st).toMatchObject({ sites: 3, untrusted: 0, verdicts: { 'same:same': 1, 'write:pair': 1, 'keep:kind': 1 }, written: { '−': 1 } });
    expect(lineText(l)).toBe('1.Qf3!−+ Kh1');
    expect(moves(lineText(l))).toEqual(['Qf3:!−+', 'Kh1:']);
  });

  it('γραμματοσειρά που το μοντέλο δεν ξέρει, ή δοκιμή χωρίς γράψιμο: μόνο μετρά', async () => {
    const a = line(NF3(['sym', 3, '']));
    const st = await readSymbols([{ l: a.l, c: a.c }], model([...probes(a.l, false), '⩲']), all);
    expect(st).toMatchObject({ untrusted: 1, agree: 0, verdicts: { 'write:junk': 1 }, written: {} });
    expect(a.l.syms).toBeUndefined();
    const b = line(NF3(['sym', 3, '']));
    expect((await readSymbols([{ l: b.l, c: b.c }], model([...probes(b.l), '⩲']), all, false)).written).toEqual({});
    expect(b.l.syms).toBeUndefined();
  });

  it('λιγότερες από 4 δοκιμές: η γραμματοσειρά δεν ελέγχεται και τίποτα δεν γράφεται', async () => {
    // «e4⩲»: μόνο το «e» και το «4» για δοκιμή
    const { l, c } = line([...word('e4', 4), ['sym', 3, '']]);
    const st = await readSymbols([{ l, c }], model([...probes(l), '⩲']), all);
    expect(st).toMatchObject({ sites: 1, probes: 2, agree: 2, untrusted: 1, written: {} });
    expect(l.syms).toBeUndefined();
  });

  it('ψηφίο κολλημένο στο τετράγωνο: θέση συμβόλου, όχι δοκιμή γραμματοσειράς', async () => {
    // «Rf5⩲ White» με το σύμβολο διαβασμένο «2»: εκεί το μοντέλο διαβάζει, σωστά, άλλο από το «2», που ως δοκιμή θα
    // μετρούσε κατά της γραμματοσειράς
    const { l, c } = line([...word('Rf5', 4), ['sym', 3, '2'], ' ', ...word('White')]);
    expect(sites(l)).toEqual(['3:suffix:2:glued']);
    const st = await readSymbols([{ l, c }], model([...probes(l), '⩲']), all);
    expect(st).toMatchObject({ sites: 1, probes: 8, agree: 8, untrusted: 0, written: { '⩲': 1 } });
    expect(lineText(l)).toBe('Rf5⩲ White');
  });

  it('στα στατιστικά του βιβλίου: μόνο όσα έχουν κάτι να πουν', () => {
    expect(glyphBookStats(noGlyphStats())).toEqual({});
    const st = { ...noGlyphStats(), untrusted: 2, written: { '⩲': 3, '±': 1 }, error: 'error: Μοντέλο συμβόλων: 3 κλάσεις αντί για 314' };
    expect(glyphBookStats(st)).toEqual({ glyphSymbols: 4, glyphUntrusted: 2, glyphError: 'Μοντέλο συμβόλων: 3 κλάσεις αντί για 314' });
  });

  it('πρόθεμα ανάμεσα σε δύο κινήσεις· ό,τι διάβασε ήδη σωστά η ανάγνωση μένει', async () => {
    const { l, c } = line(BETTER);
    const st = await readSymbols([{ l, c }], model([...probes(l), '?', '⌓']), all);
    expect(st.verdicts).toEqual({ 'same:same': 1, 'write:junk': 1 });
    expect(l.syms).toEqual([{ g: 4, s: '⌓', pre: true }]);
    expect(moves(lineText(l))).toEqual(['Nd2:?', '⌓Nf3:']);
  });

  it('«∆e4»: το πρόθεμα δεν είναι σύμβολο κομματιού· ό,τι το μοντέλο λέει κομμάτι μένει υποψήφιο', async () => {
    const delta = line([['sym', 4, ''], ...word('e4', 3), ' ', ...word('a6')]);
    expect(delta.cands.map((cd) => cd.glyph)).toEqual([0]);
    await readSymbols([{ l: delta.l, c: delta.c }], model([...probes(delta.l), 'Δ']), all);
    expect(delta.l.syms).toEqual([{ g: 0, s: '∆', pre: true }]);
    expect(withoutSymbols(delta.cands, [delta.l])).toEqual([]);
    const knight = line([['sym', 4, ''], ...word('e4', 3), ' ', ...word('a6')]);
    const st = await readSymbols([{ l: knight.l, c: knight.c }], model([...probes(knight.l), '♘']), all);
    expect(st.verdicts).toEqual({ 'keep:kind': 1 });
    expect(withoutSymbols(knight.cands, [knight.l])).toHaveLength(1);
  });

  it('έξοδος του μοντέλου με άλλο σχήμα: σφάλμα (η σελίδα μένει όπως τη διάβασε η ανάγνωση)', async () => {
    const { l, c } = line(NF3(['sym', 3, '']));
    const bad: GlyphModel = { classes: CLASSES, temperature: 1, run: async () => new Float32Array(3) };
    await expect(readSymbols([{ l, c }], bad, all)).rejects.toThrow();
    expect(l.syms).toBeUndefined();
  });
});

describe('το πακέτο του μοντέλου συμβόλων', () => {
  const saved = { ...process.env };
  const tmp: string[] = [];
  const dir = (files: string[] = []) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-glyphs-'));
    tmp.push(d);
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
      fs.writeFileSync(path.join(d, f), '');
    }
    return d;
  };
  // ο φάκελος τοπικών δεδομένων (appLocalDir) σε νέο προσωρινό φάκελο, σε κάθε λειτουργικό: LOCALAPPDATA στα Windows,
  // XDG_DATA_HOME στο Linux, ~/Library/Application Support (από το HOME) στο macOS· τα `files` μπαίνουν μέσα του
  const HOME = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'XDG_DATA_HOME'];
  const home = (files: string[] = []) => {
    const d = dir();
    for (const k of HOME) process.env[k] = d;
    const local = appLocalDir();
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(local, f)), { recursive: true });
      fs.writeFileSync(path.join(local, f), '');
    }
    return local;
  };
  // (κάθε δοκιμή ορίζει μόνη της το περιβάλλον, όχι όπως το έχει το κέλυφος: π.χ. με το KNIGHTBASE_GLYPHS_DIR της
  // δοκιμής με το πραγματικό μοντέλο πιο κάτω, που έχει ήδη πάρει τη δική της διαδρομή)
  beforeEach(() => {
    delete process.env.KNIGHTBASE_GLYPHS;
    delete process.env.KNIGHTBASE_GLYPHS_DIR;
  });
  afterEach(() => {
    for (const k of ['KNIGHTBASE_GLYPHS', 'KNIGHTBASE_GLYPHS_DIR', 'KNIGHTBASE_PPOCR_DIR', ...HOME]) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const MODEL = ['chess-glyphs.onnx', 'chess-glyphs.json'];

  it('φάκελος δοκιμών, κλειδί του πακέτου, φάκελος του χρήστη· «off» και «shadow»', () => {
    home();
    const env = dir(MODEL);
    process.env.KNIGHTBASE_GLYPHS_DIR = env;
    expect(findGlyphs('x')).toEqual({ onnx: path.join(env, MODEL[0]), json: path.join(env, MODEL[1]), mode: 'on' });
    process.env.KNIGHTBASE_GLYPHS = 'shadow';
    expect(findGlyphs('x')?.mode).toBe('shadow');
    // (ό,τι δεν το ανάβει ρητά το σβήνει)
    for (const off of ['off', '0', 'false', 'no', 'nein']) {
      process.env.KNIGHTBASE_GLYPHS = off;
      expect(findGlyphs('x')).toBeUndefined();
    }
    process.env.KNIGHTBASE_GLYPHS = 'true';
    expect(findGlyphs('x')?.mode).toBe('on');
    delete process.env.KNIGHTBASE_GLYPHS;
    delete process.env.KNIGHTBASE_GLYPHS_DIR;
    const pack = dir(MODEL.map((f) => `models/glyphs/${f}`));
    expect(findGlyphs(pack, 'models/glyphs')?.onnx).toBe(path.join(pack, 'models', 'glyphs', MODEL[0]));
    expect(findGlyphs(pack, 'models/none')).toBeUndefined();
    const local = home(MODEL.map((f) => `ocr/glyphs/${f}`));
    expect(findGlyphs(pack, 'models/none')?.onnx).toBe(path.join(local, 'ocr', 'glyphs', MODEL[0]));
  });

  it('το πακέτο του αναγνώστη το δίνει μαζί του, αν βρεθεί· τα παλιά πακέτα μένουν ίδια', () => {
    home();
    const files = ['rt/index.js', 'det.onnx', 'rec.onnx', 'rec.yml'];
    const pack = dir([...files, ...MODEL.map((f) => `glyphs/${f}`)]);
    const json = { runtime: 'rt', det: 'det.onnx', rec: 'rec.onnx', dict: 'rec.yml' };
    fs.mkdirSync(path.join(pack, 'rt'), { recursive: true });
    process.env.KNIGHTBASE_PPOCR_DIR = pack;
    fs.writeFileSync(path.join(pack, 'ppocr.json'), JSON.stringify(json));
    expect(findPpocr()).not.toHaveProperty('glyphs');
    expect(findPpocr()?.det).toBe(path.join(pack, 'det.onnx'));
    fs.writeFileSync(path.join(pack, 'ppocr.json'), JSON.stringify({ ...json, glyphs: 'glyphs' }));
    expect(findPpocr()?.glyphs?.onnx).toBe(path.join(pack, 'glyphs', MODEL[0]));
  });

  // με το πραγματικό μοντέλο (KNIGHTBASE_GLYPHS_DIR) και το πακέτο του αναγνώστη εγκατεστημένο: φορτώνει και τρέχει
  const real = process.env.KNIGHTBASE_GLYPHS_DIR ? findPpocr() : null;
  it.skipIf(!real?.glyphs)(
    'με το πραγματικό μοντέλο: ο αναγνώστης το φορτώνει (περιγραφικό, sha256, κλάσεις) και μετρά ανά σελίδα',
    async () => {
      const pp = new PpOcr(real!, 1);
      try {
        await pp.ready;
        expect(pp.glyphs).toBe(real!.glyphs!.mode);
        const page = await pp.read(1, { w: 400, h: 300, px: new Uint8Array(400 * 300).fill(255) });
        expect(page.sym?.pages).toBe(1);
      } finally {
        pp.close();
      }
    },
    120_000,
  );
});
