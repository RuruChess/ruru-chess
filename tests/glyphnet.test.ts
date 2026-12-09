/** Το μοντέλο συμβόλων χωρίς το onnxruntime: εικόνα εισόδου ίδια με του cv2, βέτο, σημασία των κλάσεων, απόφαση. */
import { describe, expect, it } from 'vitest';
import { nagsOf, tokenize } from '../src/core/bookparse.ts';
import {
  P_AGREE,
  P_ALONE,
  choose,
  cv2Resize,
  decide,
  fits,
  glyphKind,
  glyphProbs,
  glyphTensor,
  glyphText,
  readGlyphManifest,
  refHeight,
  sameReading,
  topGuesses,
  type Guess,
  type Site,
} from '../src/server/books/glyphnet.ts';
import { CV2_CASES, CV2_VERSION, cv2Input } from './glyphnet-cv2.ts';

const manifest = (over: Record<string, unknown> = {}) => ({
  kind: 'chess-glyphs',
  input: { name: 'glyphs', shape: ['batch', 1, 32, 32], color: 'gray', range: [0, 1], resize: 'linear' },
  output: { name: 'logits', classes: ['a', '±', '⩲', 'č\t'] },
  temperature: 1.5,
  temperature_applied: false,
  onnx_sha256: 'ab'.repeat(32),
  ...over,
});

describe('μοντέλο συμβόλων', () => {
  it(`η εικόνα εισόδου είναι ίδια byte προς byte με το cv2.resize (OpenCV ${CV2_VERSION})`, () => {
    for (const c of CV2_CASES) {
      const got = cv2Resize({ w: c.w, h: c.h, px: cv2Input(c.w, c.h, c.kind) }, 32, 32);
      expect(Buffer.from(got).toString('base64'), `${c.w}×${c.h}/${c.kind}`).toBe(c.out);
    }
  });

  it('ο γλύφος κόβεται στα όρια του (μέσα) και τεντώνεται σε 32×32, γκρι 0…1', () => {
    const img = { w: 10, h: 12, px: cv2Input(10, 12, 1) };
    const crop = new Uint8Array(4 * 6);
    for (let y = 0; y < 6; y++) for (let x = 0; x < 4; x++) crop[y * 4 + x] = img.px[(3 + y) * 10 + 2 + x];
    const want = cv2Resize({ w: 4, h: 6, px: crop }, 32, 32);
    const out = new Float32Array(2 * 1024);
    glyphTensor(img, { x0: 2, y0: 3, x1: 5, y1: 8 }, out, 1024);
    expect(out.subarray(0, 1024).every((v) => v === 0)).toBe(true);
    expect(Array.from(out.subarray(1024), (v) => Math.round(v * 255))).toEqual(Array.from(want));
  });

  it('το περιγραφικό αρχείο ελέγχεται', () => {
    const m = readGlyphManifest(manifest());
    expect(m).toMatchObject({ input: 'glyphs', output: 'logits', temperature: 1.5, onnxSha: 'ab'.repeat(32) });
    // κλάση με χαρακτήρα ελέγχου: δεν γράφεται ποτέ
    expect(m.classes).toEqual(['a', '±', '⩲', '']);
    expect(readGlyphManifest(manifest({ temperature_applied: true })).temperature).toBe(1);
    expect(() => readGlyphManifest(manifest({ kind: 'chess-pieces' }))).toThrow();
    expect(() => readGlyphManifest(manifest({ input: { name: 'g', shape: ['b', 1, 64, 64], color: 'gray', range: [0, 1], resize: 'linear' } }))).toThrow();
    expect(() => readGlyphManifest(manifest({ output: { name: 'logits', classes: ['a', 'a'] } }))).toThrow();
    expect(() => readGlyphManifest(manifest({ temperature: 0 }))).toThrow();
  });

  it('πιθανότητες με θερμοκρασία και οι πρώτες κλάσεις', () => {
    const logits = Float32Array.of(9, 9, 0, Math.log(3));
    const p1 = glyphProbs(logits, 1, 2, 1);
    expect(p1[0]).toBeCloseTo(0.25, 6);
    expect(p1[1]).toBeCloseTo(0.75, 6);
    const p2 = glyphProbs(logits, 1, 2, 2);
    expect(p2[1]).toBeCloseTo(Math.sqrt(3) / (1 + Math.sqrt(3)), 6);
    expect(topGuesses(Float32Array.of(0.1, 0.6, 0.3), ['a', 'b', 'c'], 2)).toEqual([
      { cls: 'b', p: expect.closeTo(0.6, 6) },
      { cls: 'c', p: expect.closeTo(0.3, 6) },
    ]);
  });

  it('γεωμετρικό βέτο: απορρίπτει μόνο το αδύνατο, και η επόμενη κλάση παίρνει τη θέση', () => {
    expect(fits('-', 5, 20, null)).toBe(false);
    expect(fits('-', 20, 5, null)).toBe(true);
    expect(fits(':', 20, 8, null)).toBe(false);
    expect(fits(':', 5, 18, null)).toBe(true);
    expect(fits('=', 20, 8, null)).toBe(true);
    expect(fits('!', 5, 20, null)).toBe(true);
    expect(fits('!', 11, 20, null)).toBe(false);
    // τελεία και γεμάτο τετράγωνο: μόνο το μέγεθος, και μόνο με ύψος αναφοράς
    expect(fits('.', 8, 8, 20)).toBe(true);
    expect(fits('.', 16, 16, 20)).toBe(false);
    expect(fits('■', 16, 16, 20)).toBe(true);
    expect(fits('■', 8, 8, 20)).toBe(false);
    expect(fits('.', 16, 16, null)).toBe(true);
    const top: Guess[] = [
      { cls: ':', p: 0.7 },
      { cls: '=', p: 0.25 },
    ];
    expect(choose(top, 20, 8, null)).toEqual({ cls: '=', p: 0.25 });
    expect(choose(top.slice(0, 1), 20, 8, null)).toBeNull();
  });

  it('ύψος αναφοράς: η διάμεσος, εκτός από σελίδα με τελείες στη γραμμή των γραμμάτων', () => {
    const text = Array.from({ length: 40 }, (_, i): [number, number] => [100 + 30 * (i % 10), 119 + 30 * (i % 10)]);
    expect(refHeight([...text, [300, 303], [330, 333]])).toBe(20);
    // περιεχόμενα: πολλές τελείες (ύψος 4) μέσα στη γραμμή κάθε τίτλου (ύψος 20)
    const toc: Array<[number, number]> = [];
    for (let r = 0; r < 5; r++) {
      toc.push([100 + 40 * r, 119 + 40 * r], [100 + 40 * r, 119 + 40 * r]);
      for (let k = 0; k < 20; k++) toc.push([112 + 40 * r, 115 + 40 * r]);
    }
    expect(refHeight(toc)).toBe(20);
    expect(refHeight([])).toBeNull();
  });

  it('σημασία των κλάσεων: κάθε σύμβολο που γράφεται το διαβάζει ο αναλυτής του βιβλίου', () => {
    // (το «⊕» είναι κλάση μόνο σε νεότερα μοντέλα· στο παλιό δεν βγαίνει ποτέ)
    for (const cls of ['!', '?', '!!', '??', '!?', '?!', '±', '∓', '⩲', '⩱', '∞', '=', '+-', '-+', '□', '↑', '→', '⇄', '⟳', '⨀', '⯹', '⊕']) {
      expect(glyphKind(cls), cls).toBe('suffix');
      const text = glyphText(cls);
      const mv = tokenize([{ text: `12.Nf3${text} a6`, main: false }]).find((t) => t.k === 'move');
      expect(mv?.k === 'move' && mv.nags, cls).toBe(text);
      expect(nagsOf(text, true).length, cls).toBeGreaterThan(0);
    }
    expect(glyphKind('⌓')).toBe('prefix');
    expect(tokenize([{ text: `${glyphText('⌓')} 12.Nf3`, main: false }]).find((t) => t.k === 'move')).toMatchObject({ pre: '⌓' });
    // «∆ Ng5» (με την ιδέα): μένει κείμενο
    expect(glyphText('Δ')).toBe('∆');
    expect(tokenize([{ text: `12.Nf3 ${glyphText('Δ')} Ng5`, main: false }]).filter((t) => t.k === 'move')).toHaveLength(1);
    expect(glyphKind('♘')).toBe('piece');
    expect(glyphKind('♕x')).toBe('piece');
    expect(glyphKind('○')).toBe('mark');
    expect(glyphKind('△')).toBe('mark');
    expect(glyphKind('©')).toBe('mark');
    expect(glyphKind('e')).toBe('text');
    expect(glyphKind('ffi')).toBe('text');
    expect(glyphKind('')).toBe('text');
    // κλάσεις με όνομα ιδιότητας κάθε αντικειμένου (έρχονται από αρχείο): απλό κείμενο, χωρίς βέτο
    for (const cls of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(glyphKind(cls), cls).toBe('text');
      expect(glyphText(cls), cls).toBe('');
      expect(fits(cls, 20, 8, 20), cls).toBe(true);
    }
  });

  it('απόφαση: γράφει σύμβολο μόνο όπου η ανάγνωση κειμένου δεν βοήθησε ή δεν μπορούσε', () => {
    const site = (over: Partial<Site>): Site => ({ ctx: 'suffix', top: [{ cls: '⩲', p: 0.97 }], w: 20, h: 20, ref: 20, ocr: '', ocrP: 1, glued: false, rule: null, ...over });
    const all = () => true;
    const noNew = (t: string) => !['⩲', '⩱', '⟳', '⌓', '⨀', '=/∞'].includes(t);
    const d = (over: Partial<Site>, can: (t: string) => boolean = all) => {
      const v = decide(site(over), can);
      return `${v.action}:${v.text}:${v.why}`;
    };
    // γλύφος που δεν διαβάστηκε, ιδεόγραμμα, ψηφίο κολλημένο στην κίνηση, χαμηλή σιγουριά
    expect(d({})).toBe('write:⩲:junk');
    expect(d({ ocr: '土' })).toBe('write:⩲:junk');
    expect(d({ ocr: '2', glued: true, top: [{ cls: '±', p: 0.95 }] })).toBe('write:±:junk');
    expect(d({ ocr: 'f', ocrP: 0.3 })).toBe('write:⩲:junk');
    // σύμβολο που η ανάγνωση κειμένου δεν έχει στο λεξικό της: το «±» της ήταν ό,τι πλησιέστερο
    expect(d({ ocr: '±', ocrP: 0.95 }, noNew)).toBe('write:⩲:outside');
    expect(d({ ocr: '±', ocrP: 0.95, top: [{ cls: '∓', p: 0.95 }] })).toBe('keep:∓:ocr');
    expect(d({ ocr: '±', top: [{ cls: '±', p: 0.99 }] })).toBe('same:±:same');
    expect(d({ ocr: '+-', top: [{ cls: '+-', p: 0.99 }] })).toBe('same:+−:same');
    // «≤» μπαίνει μόνο πριν από κίνηση: κολλητά μετά από κίνηση είναι το ⇄ που η ανάγνωση κειμένου διάβασε λάθος
    expect(d({ ocr: '≤', ocrP: 0.95, top: [{ cls: '⇄', p: 0.95 }] })).toBe('write:⇄:place');
    expect(d({ ocr: '≤', ocrP: 0.95, top: [{ cls: '⇄', p: 0.5 }] })).toBe('keep:⇄:low');
    expect(d({ ctx: 'prefix', ocr: '≤', ocrP: 0.95, top: [{ cls: '⌓', p: 0.95 }] })).toBe('keep:⌓:ocr');
    // κλάση που δεν είναι σύμβολο της θέσης (κομμάτι, γράμμα): τίποτα
    expect(d({ top: [{ cls: '♔', p: 0.95 }] })).toBe('keep::kind');
    expect(d({ top: [{ cls: 'e', p: 0.99 }] })).toBe('keep::kind');
    expect(d({ top: [{ cls: '⌓', p: 0.99 }] })).toBe('keep:⌓:kind');
    expect(d({ ctx: 'prefix', top: [{ cls: '⌓', p: 0.99 }] })).toBe('write:⌓:junk');
    // κανόνες σχήματος: διαφωνία = τίποτα, συμφωνία = αρκεί μικρότερη σιγουριά
    expect(d({ rule: '±', top: [{ cls: '⩲', p: 0.99 }] })).toBe('keep:⩲:rule');
    expect(d({ top: [{ cls: '⩲', p: (P_AGREE + P_ALONE) / 2 }] })).toBe('keep:⩲:low');
    expect(d({ rule: '⩲', top: [{ cls: '⩲', p: (P_AGREE + P_ALONE) / 2 }] })).toBe('write:⩲:junk');
    // βέτο: το «:» δεν χωρά σε φαρδύ γλύφο, μένει το «=»
    expect(d({ w: 20, h: 8, rule: '=', top: [{ cls: ':', p: 0.3 }, { cls: '=', p: 0.65 }] })).toBe('write:=:junk');
    expect(d({ w: 20, h: 8, top: [{ cls: ':', p: 0.99 }] })).toBe('keep::veto');
    // δύο «!» κολλημένα σε έναν γλύφο: δεν είναι «!», και το «!!» δεν είναι αρκετά σίγουρο
    expect(d({ w: 11, h: 20, top: [{ cls: '!', p: 0.97 }, { cls: '!!', p: 0.02 }] })).toBe('keep:!!:low');
    expect(d({ w: 5, h: 20, top: [{ cls: '!', p: 0.97 }] })).toBe('write:!:junk');
    // άλλο σύμβολο της ανάγνωσης («∓» ως «+»): μόνο όταν μοντέλο πολύ σίγουρο και κανόνες συμφωνούν
    expect(d({ ocr: '+', ocrP: 0.95, rule: '∓', top: [{ cls: '∓', p: 0.99 }] })).toBe('write:∓:agree');
    expect(d({ ocr: '+', ocrP: 0.95, rule: '∓', top: [{ cls: '∓', p: (P_AGREE + P_ALONE) / 2 }] })).toBe('keep:∓:ocr');
    expect(d({ ocr: '+', ocrP: 0.95, top: [{ cls: '∓', p: 0.99 }] })).toBe('keep:∓:ocr');
    expect(d({ ocr: 'e', ocrP: 0.95, rule: '∓', top: [{ cls: '∓', p: 0.99 }] })).toBe('keep:∓:ocr');
  });

  it('απόφαση: το μείον κολλητά σε «+» και τα σύμβολα που βλέπουν οι κανόνες σχήματος από τη δομή τους', () => {
    const site = (over: Partial<Site>): Site => ({ ctx: 'suffix', top: [{ cls: '—', p: 0.95 }], w: 28, h: 2, ref: 30, ocr: '', ocrP: 1, glued: false, rule: null, ...over });
    const d = (over: Partial<Site>) => {
      const v = decide(site(over), () => true);
      return `${v.action}:${v.text}:${v.why}`;
    };
    // «Qf3!−+»: παύλα που δεν διαβάστηκε, κολλητά σε «+»
    expect(d({ pair: true })).toBe('write:−:pair');
    expect(d({})).toBe('keep::kind');
    expect(d({ pair: true, ocr: '-' })).toBe('keep::kind');
    expect(d({ pair: true, top: [{ cls: '—', p: 0.6 }] })).toBe('keep::kind');
    expect(d({ pair: true, ctx: 'prefix' })).toBe('keep::kind');
    // το μοντέλο μοιράζει την ίδια παύλα στις κλάσεις παύλας: μετρά το άθροισμά τους, όχι οι άλλες κλάσεις
    expect(d({ pair: true, top: [{ cls: '—', p: 0.63 }, { cls: '–', p: 0.18 }, { cls: '−', p: 0.1 }] })).toBe('write:−:pair');
    expect(d({ pair: true, top: [{ cls: '—', p: 0.63 }, { cls: '_', p: 0.2 }, { cls: '–', p: 0.1 }] })).toBe('keep::kind');
    // (όχι γλύφος που δεν είναι παύλα: το βέτο κρατά το σχήμα)
    expect(d({ pair: true, w: 20, h: 20 })).toBe('keep::veto');
    // ⨀ που το μοντέλο διαβάζει «O» και η ανάγνωση «0»
    const ring = { w: 37, h: 38, top: [{ cls: 'O', p: 0.99 }] };
    expect(d({ ...ring, rule: '⨀', ocr: '0', ocrP: 0.9 })).toBe('write:⨀:shape');
    expect(d({ ...ring, rule: '⨀' })).toBe('write:⨀:shape');
    expect(d({ ...ring, rule: '⨀', ocr: 'e', ocrP: 0.9 })).toBe('keep::kind');
    expect(d({ ...ring, rule: '⨀', ctx: 'prefix' })).toBe('keep::kind');
    expect(d({ ...ring })).toBe('keep::kind');
    expect(d({ ...ring, rule: '⨀', top: [{ cls: '♔', p: 0.95 }] })).toBe('keep::kind');
    // «=» πάνω από «∞» όπου το μοντέλο δεν ξέρει· όχι όταν ξέρει άλλο, ούτε με το «∞ πάνω από =» των κανόνων (βγαίνει
    // και σε σύμβολα κομματιών)
    const comp = { w: 28, h: 36 };
    expect(d({ ...comp, rule: '⯹', top: [{ cls: '♔', p: 0.38 }] })).toBe('write:=/∞:shape');
    expect(d({ ...comp, rule: '⯹', top: [{ cls: '♔', p: 0.9 }] })).toBe('keep::kind');
    expect(d({ ...comp, rule: '=/∞', top: [{ cls: '♔', p: 0.38 }] })).toBe('keep::kind');
  });

  it('έλεγχος γραμματοσειράς: οι κλάσεις που το τέντωμα κάνει ίδιες λογίζονται ίδιες', () => {
    expect(sameReading('I', 'l')).toBe(true);
    expect(sameReading('O', '0')).toBe(true);
    expect(sameReading('S', 's')).toBe(true);
    expect(sameReading('e', 'e')).toBe(true);
    expect(sameReading('e', 'c')).toBe(false);
    expect(sameReading('', 'x')).toBe(false);
  });
});
