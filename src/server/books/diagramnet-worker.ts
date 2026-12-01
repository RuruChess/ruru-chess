// Η διεργασία του πακέτου διαγραμμάτων (βλ. diagramnet.ts): φορτώνει το `recognize.js` του πακέτου (όρισμα) και
// απαντά σε μηνύματα { id, w, h, px } με τη θέση. Τερματίζεται μόνο με kill.
import { pathToFileURL } from 'node:url';
import { netPlacement, type NetResult } from './netorient.ts';

type Grid = { xs: number[]; ys: number[] };
type Recognize = (img: { w: number; h: number; d: Float32Array }, opts?: { grid?: Grid }) => NetResult & { ok: boolean; confidence?: number };
let recognize: Recognize | null = null;
let failed = '';
try {
  recognize = ((await import(pathToFileURL(process.argv[2]).href)) as { recognize: Recognize }).recognize;
} catch (e) {
  failed = String((e as Error)?.message ?? e);
}

process.on('message', (m: { id: number; w: number; h: number; px: Uint8Array; grid?: Grid }) => {
  if (!recognize) {
    process.send!({ id: m.id, error: failed || 'no recognize' });
    return;
  }
  try {
    const d = new Float32Array(m.w * m.h);
    for (let i = 0; i < d.length; i++) d[i] = m.px[i] / 255;
    let r = recognize({ w: m.w, h: m.h, d });
    // το πακέτο δεν βρήκε μόνο του τη σκακιέρα: με τις γραμμές του πλέγματος που βρήκαμε εμείς (όταν δόθηκαν)
    if (!(r.ok && r.placement) && m.grid) r = recognize({ w: m.w, h: m.h, d }, { grid: m.grid });
    // (χωρίς συντεταγμένες, γύρισμα 180° από τα πιόνια μόνο σε καθαρό άνοιγμα/μέσο παιχνίδι: βλ. netorient.ts)
    process.send!({ id: m.id, ok: r.ok && Boolean(r.placement), placement: netPlacement(r), confidence: r.confidence ?? 0 });
  } catch (e) {
    process.send!({ id: m.id, error: String((e as Error)?.message ?? e) });
  }
});
