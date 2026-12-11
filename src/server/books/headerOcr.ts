/**
 * «Κεφαλίδα» της προβολής PDF σε σκαναρισμένη σελίδα (POST /api/book/header-ocr): το απόκομμα (εικόνα) διαβάζεται με
 * τον αναγνώστη σκαναρισμένων (PP-OCR, όταν είναι εγκατεστημένος) ή με το εγγενές OCR του λειτουργικού, και οι λέξεις
 * του γίνονται γραμμές κειμένου (headerSnip.ts: `textLines`), από πάνω προς τα κάτω. Ο αναγνώστης μένει ανοιχτός λίγο
 * μετά την ανάγνωση (η επόμενη κεφαλίδα έρχεται συνήθως σε λίγα δευτερόλεπτα) και κλείνει μόνος του.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { textLines, type TextPiece } from '../../core/headerSnip.ts';
import { lineText, type PLine } from './figurines.ts';
import { SystemOcr, ocrRuntimeAvailable, type OcrPage } from './ocr.ts';
import { PpOcr, findPpocr } from './ppocr.ts';
import { writeBmp, type Gray } from './vision.ts';

/** πόση ώρα μένει ανοιχτός ο αναγνώστης χωρίς νέα κεφαλίδα */
const IDLE_MS = 90_000;

/**
 * Λευκό περιθώριο γύρω από το απόκομμα: κείμενο που ακουμπά την άκρη της εικόνας (το ορθογώνιο σύρεται συνήθως
 * σφιχτά γύρω από τα ονόματα) το διαβάζουν χειρότερα και οι δύο αναγνώστες (π.χ. χάνεται η παύλα ανάμεσα στους παίκτες).
 */
export function padWhite(img: Gray, pad = Math.max(16, Math.round(Math.min(img.h, 400) * 0.25))): Gray {
  const w = img.w + 2 * pad;
  const h = img.h + 2 * pad;
  const px = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < img.h; y++) px.set(img.px.subarray(y * img.w, (y + 1) * img.w), (y + pad) * w + pad);
  return { w, h, px };
}

/** Οι λέξεις του OCR του λειτουργικού ως κομμάτια κειμένου (γραμμή βάσης: το κάτω μέρος της λέξης). */
export function systemPieces(page: Pick<OcrPage, 'lines'>): TextPiece[] {
  return page.lines.flat().map((w) => ({ str: w.text, x: w.x, y: w.y + w.h, w: w.w, h: w.h }));
}

/** Οι γραμμές του αναγνώστη σκαναρισμένων ως κομμάτια κειμένου (μία ανά πλαίσιο γραμμής). */
export function ppPieces(lines: readonly PLine[]): TextPiece[] {
  return lines.map((l) => ({ str: lineText(l), x: l.box.x0, y: l.box.y1, w: l.box.x1 - l.box.x0, h: l.box.y1 - l.box.y0 }));
}

type Engine = { kind: 'ppocr'; ocr: PpOcr } | { kind: 'system'; ocr: SystemOcr };
let engine: Engine | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;
/** μία ανάγνωση τη φορά (ο αναγνώστης παίρνει εντολές σειριακά) */
let queue: Promise<unknown> = Promise.resolve();

function closeEngine(): void {
  if (idle) clearTimeout(idle);
  idle = null;
  const e = engine;
  engine = null;
  if (e?.kind === 'ppocr') e.ocr.close();
  else e?.ocr.kill();
}

function getEngine(): Engine {
  if (engine) return engine;
  const pack = findPpocr();
  if (pack) engine = { kind: 'ppocr', ocr: new PpOcr(pack) };
  else if (ocrRuntimeAvailable()) engine = { kind: 'system', ocr: new SystemOcr(null) };
  else throw new Error('Δεν υπάρχει OCR σε αυτόν τον υπολογιστή (ούτε ο αναγνώστης σκαναρισμένων)');
  return engine;
}

/** Οι γραμμές κειμένου μιας εικόνας κεφαλίδας, και ποιος αναγνώστης τη διάβασε. */
export function headerOcr(crop: Gray): Promise<{ lines: string[]; engine: 'ppocr' | 'system' }> {
  const run = queue.then(async () => {
    if (idle) clearTimeout(idle);
    const e = getEngine();
    const img = padWhite(crop);
    try {
      if (e.kind === 'ppocr') {
        const r = await e.ocr.read(1, img);
        return { lines: textLines(ppPieces(r.lines)), engine: e.kind };
      }
      const bmp = path.join(os.tmpdir(), `ruru-header-${process.pid}-${Date.now()}.bmp`);
      fs.writeFileSync(bmp, writeBmp(img));
      try {
        const r = await e.ocr.ocr(1, bmp);
        if (r.error) throw new Error(r.error);
        return { lines: textLines(systemPieces(r)), engine: e.kind };
      } finally {
        fs.rmSync(bmp, { force: true });
      }
    } catch (err) {
      // (ο αναγνώστης ίσως σταμάτησε: ξεκινά από την αρχή την επόμενη φορά)
      closeEngine();
      throw err;
    } finally {
      if (engine) {
        idle = setTimeout(closeEngine, IDLE_MS);
        idle.unref?.();
      }
    }
  });
  queue = run.catch(() => {});
  return run;
}
