// Προαιρετικό πακέτο αναγνώρισης θέσης διαγραμμάτων (chess-diagram-net, AGPL-3.0): ξεχωριστό πρόγραμμα, αμετάβλητο, με
// την άδειά του, που τρέχει σε δική του διεργασία (`diagramnet-worker.ts`). Ο δικός μας αναγνώστης (vision.ts + pieces.ts)
// βρίσκει τις σκακιέρες σωστά αλλά σε σκαναρισμένα διαγράμματα μπερδεύει τα ονόματα των κομματιών· με το πακέτο οι
// θέσεις των διαγραμμάτων-εικόνων έρχονται από αυτό.
// Πακέτο: ρητή εγκατάσταση στο `%LOCALAPPDATA%\Ruru\diagram\cdn` ή στο `KNIGHTBASE_CDN_DIR` (δοκιμές).
// Αν δεν υπάρχει, το μοντέλο που περιλαμβάνεται στο macOS χρησιμοποιείται μόνο στο macOS.
import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Gray } from './vision.ts';
import { appLocalDir } from '../rename.ts';

/** Το πακέτο, αν είναι εγκατεστημένο: η διαδρομή του `recognize.js`. */
export function findDiagramNet(platform: NodeJS.Platform = process.platform): string | null {
  const dir = process.env.KNIGHTBASE_CDN_DIR || path.join(appLocalDir(), 'diagram', 'cdn');
  const entry = path.join(dir, 'diagram', 'recognize.js');
  if (fs.existsSync(entry)) return entry;
  // An explicit override can disable the recognizer for tests or select a custom installation.
  if (process.env.KNIGHTBASE_CDN_DIR || platform !== 'darwin') return null;
  // The pure JavaScript recognizer needs neither the Windows OCR pack nor a native runtime.
  const bundled = fileURLToPath(new URL('./vendor/chess-diagram-net/diagram/recognize.js', import.meta.url));
  return fs.existsSync(bundled) ? bundled : null;
}

/** Απόκομμα για το πακέτο· `grid`: οι 9 κάθετες και οι 9 οριζόντιες γραμμές του πλέγματος, σε pixel του αποκόμματος. */
export type NetCrop = Gray & { grid?: { xs: number[]; ys: number[] } };

export interface NetBoard {
  /** πρώτο πεδίο του FEN, από την πλευρά των λευκών */
  placement: string;
  confidence: number;
}

type Reply = { id: number; ok?: boolean; error?: string; placement?: string; confidence?: number };

export class DiagramNet {
  private p: ChildProcess;
  private next = 1;
  private waiting = new Map<number, (r: Reply) => void>();
  private dead = false;

  constructor(entry: string) {
    this.p = fork(fileURLToPath(new URL('./diagramnet-worker.ts', import.meta.url)), [entry], { serialization: 'advanced', execArgv: [], stdio: ['ignore', 'ignore', process.env.KNIGHTBASE_CDN_STDERR ? 'inherit' : 'ignore', 'ipc'], windowsHide: true });
    const fail = () => {
      this.dead = true;
      for (const w of this.waiting.values()) w({ id: 0, error: 'stopped' });
      this.waiting.clear();
    };
    this.p.on('message', (r: Reply) => {
      const w = this.waiting.get(r.id);
      this.waiting.delete(r.id);
      w?.(r);
    });
    this.p.on('error', fail);
    this.p.on('exit', fail);
  }

  /**
   * Η θέση ενός αποκόμματος με τη σκακιέρα (και λίγο περιθώριο γύρω της)· null αν δεν βρέθηκε. `grid`: οι γραμμές του
   * πλέγματος στο απόκομμα, για δεύτερη προσπάθεια όταν το πακέτο δεν βρίσκει μόνο του τη σκακιέρα.
   */
  read(img: NetCrop): Promise<NetBoard | null> {
    if (this.dead) return Promise.resolve(null);
    const id = this.next++;
    return new Promise((resolve) => {
      this.waiting.set(id, (r) => resolve(r.ok && r.placement ? { placement: r.placement, confidence: r.confidence ?? 0 } : null));
      this.p.send({ id, w: img.w, h: img.h, px: img.px, grid: img.grid }, (e) => {
        if (!e) return;
        this.waiting.delete(id);
        resolve(null);
      });
    });
  }

  /** η διεργασία σταμάτησε (ή έκλεισε): χρειάζεται νέα */
  get closed(): boolean {
    return this.dead;
  }

  close(): void {
    this.dead = true;
    if (this.p.exitCode === null) this.p.kill();
  }
}

/**
 * Οι θέσεις όλων των αποκομμάτων, σε έως 3 διεργασίες (≈ 1″ ανά διάγραμμα η καθεμιά). `null` στη θέση ενός αποκόμματος:
 * δεν βρέθηκε ή δεν υπάρχει απόκομμα.
 */
export async function readDiagrams(entry: string, crops: Array<Gray | null>, signal?: AbortSignal): Promise<Array<NetBoard | null>> {
  const todo = crops.filter(Boolean).length;
  if (!todo) return crops.map(() => null);
  const nets = Array.from({ length: netLanes(todo) }, () => new DiagramNet(entry));
  const abort = () => nets.forEach((n) => n.close());
  signal?.addEventListener('abort', abort);
  try {
    return await readWith(nets, crops, signal);
  } finally {
    signal?.removeEventListener('abort', abort);
    abort();
  }
}

/** Πόσες διεργασίες για `n` αποκόμματα (έως 3, ανάλογα με τους πυρήνες). */
export function netLanes(n: number): number {
  return Math.max(1, Math.min(3, Math.floor(os.cpus().length / 4), n));
}

/** Οι θέσεις των αποκομμάτων με διεργασίες που υπάρχουν ήδη (δεν τις κλείνει). */
export async function readWith(nets: DiagramNet[], crops: Array<NetCrop | null>, signal?: AbortSignal): Promise<Array<NetBoard | null>> {
  const out: Array<NetBoard | null> = crops.map(() => null);
  const todo = crops.flatMap((c, i) => (c ? [i] : []));
  let next = 0;
  await Promise.all(
    nets.map(async (net) => {
      for (let k = next++; k < todo.length; k = next++) {
        if (signal?.aborted) return;
        out[todo[k]] = await net.read(crops[todo[k]]!);
      }
    }),
  );
  return out;
}
