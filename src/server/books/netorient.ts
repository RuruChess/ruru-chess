// Ο προσανατολισμός των θέσεων του πακέτου διαγραμμάτων (`diagramnet-worker.ts`). Χωρίς συντεταγμένες το πακέτο κρίνει
// από τα πιόνια αν το διάγραμμα είναι από την πλευρά των Μαύρων· σε φινάλε (π.χ. ένα μαύρο πιόνι στη 2η γραμμή κι ένα
// λευκό στην 4η) γυρίζει έτσι λάθος όλη τη θέση 180°. Το γύρισμα από τα πιόνια μένει μόνο σε καθαρό άνοιγμα/μέσο παιχνίδι.

/** Ό,τι χρειάζεται από την απάντηση του `recognize()` του πακέτου. */
export interface NetResult {
  /** πρώτο πεδίο του FEN, από την πλευρά των λευκών (με τον προσανατολισμό που αποφάσισε το πακέτο) */
  placement?: string;
  /** οι 8 γραμμές της εικόνας από πάνω προς τα κάτω ('.' = κενό τετράγωνο) */
  grid?: string[];
  orientation?: string;
  orientationSource?: string;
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
