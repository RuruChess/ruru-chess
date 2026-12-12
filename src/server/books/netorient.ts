// Ο προσανατολισμός και η επιλογή θέσης του πακέτου διαγραμμάτων (`diagramnet-worker.ts`). Χωρίς συντεταγμένες το
// πακέτο κρίνει από τα πιόνια αν το διάγραμμα είναι από την πλευρά των Μαύρων· σε φινάλε (π.χ. ένα μαύρο πιόνι στη 2η
// γραμμή κι ένα λευκό στην 4η) γυρίζει έτσι λάθος όλη τη θέση 180°. Το γύρισμα από τα πιόνια μένει μόνο σε καθαρό
// άνοιγμα/μέσο παιχνίδι.
import { validPlacement } from './diagrams.ts';

/** Ό,τι χρειάζεται από την απάντηση του `recognize()` του πακέτου. */
export interface NetResult {
  /** πρώτο πεδίο του FEN, από την πλευρά των λευκών (με τον προσανατολισμό που αποφάσισε το πακέτο) */
  placement?: string;
  /** οι 8 γραμμές της εικόνας από πάνω προς τα κάτω ('.' = κενό τετράγωνο) */
  grid?: string[];
  orientation?: string;
  orientationSource?: string;
}

/** Υποψήφια αναγνώριση θέσης (αυτόματο πλέγμα ή δοσμένο πλέγμα) για επιλογή βάσει πληρότητας τετραγώνων. */
export interface NetPickCandidate {
  placement: string;
  confidence: number;
  /** οι 8 γραμμές στη σειρά της εικόνας (αν δόθηκαν από το πακέτο) */
  grid?: string[];
  orientation?: string;
}

/**
 * Επιλογή ανάμεσα στην αυτόματη αναγνώριση (`auto`) και τη δεύτερη προσπάθεια με το δικό μας πλέγμα (`grid`), με βάση
 * την ανεξάρτητη πληρότητα των 64 τετραγώνων (`occ`, στη σειρά της εικόνας): προηγείται η έγκυρη θέση (`validPlacement`).
 * Έπειτα μετρά το άθροισμα αποκλίσεων (`miss` χαμένα κατειλημμένα + `extra` ψευδή κομμάτια σε άδεια τετράγωνα), αλλά η
 * πληρότητα έχει θόρυβο: γραμμοσκιασμένα τετράγωνα, βέλη και κύκλοι μοιάζουν κατειλημμένα, λευκά πιόνια σε σκούρο
 * τετράγωνο άδεια. Γι' αυτό το `grid` αντικαθιστά το `auto` μόνο με σαφή υπεροχή: τουλάχιστον δύο αποκλίσεις λιγότερες,
 * ή μία λιγότερη με βεβαιότητα μεγαλύτερη κατά `SURER`. Με ίσες αποκλίσεις η πληρότητα δεν ξεχωρίζει τις δύο θέσεις
 * και μένει το `auto`: σε βιβλία, σκαναρισμένα και ψηφιακά, η μεγαλύτερη βεβαιότητα έδινε εκεί πιο συχνά λάθος κομμάτι
 * (ένα αχνό κομμάτι-«φάντασμα», το χρώμα ενός ίππου), και μία απόκλιση λιγότερη με μικρότερη διαφορά βεβαιότητας ένα
 * ψευδές κομμάτι πάνω σε βέλος.
 */
export function pickNetBoard(auto: NetPickCandidate | null, grid: NetPickCandidate | null, occ: readonly boolean[]): NetPickCandidate | null {
  if (!auto) return grid;
  if (!grid) return auto;
  if (auto.placement === grid.placement) return grid.confidence > auto.confidence ? grid : auto;
  const vA = validPlacement(auto.placement);
  const vG = validPlacement(grid.placement);
  if (vA !== vG) return vG ? grid : auto;
  const fewer = occError(auto, occ) - occError(grid, occ);
  if (fewer >= 2) return grid;
  return fewer === 1 && grid.confidence >= auto.confidence + SURER ? grid : auto;
}

/** Πόσο πιο βέβαιο πρέπει να είναι το `grid` για να αντικαταστήσει το `auto` με μία μόνο απόκλιση λιγότερη. */
const SURER = 0.35;

/**
 * Έγκυρη θέση του πακέτου που συμφωνεί με όλα τα τετράγωνα: η ανάγνωση με το δικό μας πλέγμα δεν θα την αντικαθιστούσε
 * (`pickNetBoard`), και ο worker δεν τη ζητά (σε σκαναρισμένα βιβλία, τα περισσότερα αποκόμματα).
 */
export function settledNetBoard(auto: NetPickCandidate | null, occ: readonly boolean[]): boolean {
  return auto !== null && validPlacement(auto.placement) && occError(auto, occ) === 0;
}

function imageCells(c: NetPickCandidate): string[] {
  const g = c.grid;
  if (Array.isArray(g) && g.length === 8 && g.every((row) => typeof row === 'string' && row.length === 8)) return [...g.join('')];
  const cells = c.placement.replace(/\//g, '').replace(/[1-8]/g, (d) => '.'.repeat(Number(d))).split('');
  return c.orientation === 'black' ? cells.reverse() : cells;
}

function occError(c: NetPickCandidate, occ: readonly boolean[]): number {
  const cells = imageCells(c);
  if (cells.length !== 64 || occ.length !== 64) return 128;
  let err = 0;
  for (let i = 0; i < 64; i++) {
    const has = cells[i] !== '.';
    if (occ[i] !== has) err++;
  }
  return err;
}

/**
 * Η θέση του πακέτου, εκτός αν τη γύρισε μόνο από τα πιόνια (`orientationSource: 'pawns'`) χωρίς το διάγραμμα να είναι
 * καθαρά από την πλευρά των Μαύρων: τότε η θέση όπως φαίνεται η εικόνα (Λευκά κάτω). Με συντεταγμένες ή κείμενο
 * (`'coordinates'`, `'text'`) η θέση του πακέτου μένει πάντα.
 */
export function netPlacement(r: NetResult): string | undefined {
  const g = r.grid;
  if (r.orientation !== 'black' || r.orientationSource !== 'pawns') return r.placement;
  if (!Array.isArray(g) || g.length !== 8 || g.some((row) => typeof row !== 'string' || row.length !== 8)) return r.placement;
  if (blackSide(g)) return r.placement;
  return g.map((row) => row.replace(/\.+/g, (m) => String(m.length))).join('/');
}

/** Άνοιγμα/μέσο παιχνίδι από την πλευρά των Μαύρων: ≥ 4 πιόνια ανά πλευρά, τα μαύρα κατά μέσο όρο ≥ 1,5 γραμμές πιο κάτω. */
function blackSide(grid: string[]): boolean {
  const white: number[] = [];
  const black: number[] = [];
  grid.forEach((row, r) => {
    for (const ch of row) if (ch === 'P') white.push(r);
    else if (ch === 'p') black.push(r);
  });
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  return white.length >= 4 && black.length >= 4 && mean(black) - mean(white) >= 1.5;
}
