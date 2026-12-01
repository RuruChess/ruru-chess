/**
 * «Απόκομμα» της προβολής PDF (PdfPanel → POST /api/book/snip-import): οι περιοχές που έκοψε ο χρήστης, μία ή
 * περισσότερες και σε διαδοχικές σελίδες, διαβάζονται σαν σελίδες ενός σκαναρισμένου βιβλίου. Κάθε απόκομμα γίνεται μία
 * σελίδα ενός μικρού προσωρινού PDF που έχει μόνο την εικόνα του, και το `readPdfBook` το διαβάζει όπως κάθε
 * σκαναρισμένη σελίδα (αναγνώστης εικόνας ή OCR των Windows, σύμβολα κομματιών, διαγράμματα μέσα στο απόκομμα, παρτίδα
 * που συνεχίζει στο επόμενο απόκομμα), χωρίς καμία αλλαγή στην ανάγνωση των βιβλίων.
 */
import zlib from 'node:zlib';
import type { BookParagraph } from '../../core/bookparse.ts';
import type { Gray } from './vision.ts';

/** Η ανάλυση ενός αποκόμματος (pixel ανά ίντσα) για το μέγεθος της σελίδας του στο PDF: μέσα σε λογικά όρια. */
export const snipDpi = (dpi: unknown): number => Math.min(400, Math.max(100, Number(dpi) || 200));

/**
 * Τα αποκόμματα σε PDF, ένα ανά σελίδα με τη σειρά τους: η γκρι εικόνα σε όλη τη σελίδα (FlateDecode), με μέγεθος
 * σελίδας σε pt από την ανάλυσή της (`dpi`).
 */
export function snipPdf(snips: Array<{ img: Gray; dpi: number }>): Buffer {
  const objs: Array<Array<string | Buffer>> = [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    [`<< /Type /Pages /Kids [${snips.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${snips.length} >>`],
  ];
  snips.forEach(({ img, dpi }, i) => {
    const o = 3 + i * 3;
    const w = ((img.w * 72) / dpi).toFixed(2);
    const h = ((img.h * 72) / dpi).toFixed(2);
    const ops = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    const data = zlib.deflateSync(img.px);
    objs.push(
      [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${o + 2} 0 R >> >> /Contents ${o + 1} 0 R >>`],
      [`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`],
      [`<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`, data, '\nendstream'],
    );
  });
  const chunks: Buffer[] = [];
  let size = 0;
  const put = (p: string | Buffer) => {
    const b = typeof p === 'string' ? Buffer.from(p, 'latin1') : p;
    chunks.push(b);
    size += b.length;
  };
  put('%PDF-1.4\n');
  const offsets = objs.map((parts, i) => {
    const at = size;
    put(`${i + 1} 0 obj\n`);
    parts.forEach(put);
    put('\nendobj\n');
    return at;
  });
  const xref = size;
  put(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`);
  put(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

/**
 * «Από τη θέση της σκακιέρας»: πριν από τις παραγράφους των αποκομμάτων, ένα διάγραμμα με τη θέση του `startFen`, ώστε
 * οι κινήσεις τους να αναλύονται από αυτή. Χωρίς `id` (δεν είναι διάγραμμα-εικόνα: ο αναλυτής το εμπιστεύεται όπως τα
 * διαγράμματα των ψηφιακών βιβλίων) και με τον παίκτη που παίζει από το FEN.
 */
export function fromPosition(paragraphs: BookParagraph[], startFen: string): BookParagraph[] {
  const [placement, turn] = startFen.trim().split(/\s+/);
  const start: BookParagraph = {
    page: paragraphs[0]?.page ?? 1,
    indent: 0,
    heading: false,
    caption: false,
    runs: [],
    text: '',
    diagram: { placement, turn: turn === 'b' ? 'b' : 'w', label: null, caption: '' },
  };
  return [start, ...paragraphs];
}
