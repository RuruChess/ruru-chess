/**
 * Σύμβολα αξιολόγησης ζωγραφισμένα ως μικρές εικόνες μέσα στο κείμενο (±, ⩲, ⩱, ∓, ↑,
 * →, ⇄, □ δεν υπάρχουν στο κείμενο του PDF, μόνο ως εικόνες 12×13 κ.λπ.). Αναγνώριση από το σχήμα, όχι από
 * αποτυπώματα, ώστε να δουλεύει σε κάθε βιβλίο: οριζόντιες γραμμές, ο κάθετος άξονας του «+», βέλη, θηλιές του ∞, ο
 * κύκλος με την τελεία του ⨀. Και δεύτερη γνώμη για το μοντέλο συμβόλων στα σκαναρισμένα βιβλία (`glyphnet.ts`).
 */

export interface SymbolBitmap {
  w: number;
  h: number;
  /** γκρι, 0 = μαύρο */
  px: Uint8Array;
}

/** Ο χαρακτήρας που καταλαβαίνει το bookparse (nagsOf), ή null για εικόνα που δεν είναι σύμβολο. */
export function symbolOf(img: SymbolBitmap): string | null {
  const { w, h, px } = img;
  if (w < 4 || h < 4 || w > 48 || h > 48) return null;
  const dark = (x: number, y: number) => px[y * w + x] < 160;
  let x0 = w;
  let x1 = -1;
  let y0 = h;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (dark(x, y)) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  if (x1 < 0) return null;
  const W = x1 - x0 + 1;
  const H = y1 - y0 + 1;
  const row = (y: number) => {
    let n = 0;
    let first = -1;
    let last = -1;
    // το μεγαλύτερο συνεχόμενο σκούρο κομμάτι: μπάρα είναι μία γραμμή, όχι σκόρπια pixel (οι θηλιές του ∞)
    let run = 0;
    let maxRun = 0;
    for (let x = x0; x <= x1; x++)
      if (dark(x, y)) {
        n++;
        if (first < 0) first = x;
        last = x;
        maxRun = Math.max(maxRun, ++run);
      } else run = 0;
    return { n, first, last, maxRun };
  };
  const rows = Array.from({ length: H }, (_, i) => row(y0 + i));
  let filled = 0;
  for (const r of rows) filled += r.n;
  // γεμάτο τετράγωνο (π.χ. ■): όχι σύμβολο
  if (filled > 0.75 * W * H) return null;
  // άδειο τετράγωνο με περίγραμμα: □ (μοναδική κίνηση)· πλευρές ως το 1/6 του πλάτους (στη σάρωση είναι παχιές: 3 pixel
  // η καθεμία, και το τετράγωνο έβγαινε «=») και τίποτα ανάμεσά τους, γραμμή πάνω και κάτω
  const wall = Math.max(2, Math.round(W / 6));
  const inside = (y: number) => {
    for (let x = x0 + wall; x <= x1 - wall; x++) if (dark(x, y)) return true;
    return false;
  };
  const hollow = rows.slice(2, -2).filter((r, i) => r.n > 0 && r.n <= Math.max(4, 2 * wall) && r.first - x0 <= 1 && x1 - r.last <= 2 && !inside(y0 + 2 + i)).length;
  if (W >= 8 && H >= 8 && Math.abs(W - H) <= 3 && hollow >= 0.6 * (H - 4) && rows[0].n >= 0.7 * W && rows[H - 1].n >= 0.7 * W) return '□';

  // κύκλος με τελεία στο κέντρο: ⨀ (τσούγκτσβανγκ)· στη μεσαία γραμμή και στη μεσαία στήλη τρία σκούρα κομμάτια (κύκλος,
  // τελεία, κύκλος), στο 1/4 και στα 3/4 τους μόνο ο κύκλος (όχι ⊕ ⊗ ⊘ ◎ ©, ούτε «O» με λεκέ)
  if (W >= 10 && Math.abs(W - H) <= 0.15 * Math.max(W, H)) {
    const segs = (n: number, at: (i: number) => boolean) => {
      const out: Array<[number, number]> = [];
      for (let i = 0; i < n; i++) {
        if (!at(i)) continue;
        const a = i;
        while (i + 1 < n && at(i + 1)) i++;
        out.push([a, i]);
      }
      return out;
    };
    const across = (y: number) => segs(W, (i) => dark(x0 + i, y0 + y));
    const down = (x: number) => segs(H, (i) => dark(x0 + x, y0 + i));
    const edges = (s: Array<[number, number]>, n: number) => s[0][0] <= 0.2 * n && s[s.length - 1][1] >= 0.8 * n - 1;
    const ring = (s: Array<[number, number]>, n: number) => s.length === 2 && edges(s, n);
    const dot = (s: Array<[number, number]>, n: number) => {
      if (s.length !== 3 || !edges(s, n)) return false;
      const len = s[1][1] - s[1][0] + 1;
      return len >= 0.1 * n && len <= 0.35 * n && Math.abs((s[1][0] + s[1][1]) / 2 - (n - 1) / 2) <= 0.12 * n;
    };
    const near = (c: number, ok: (k: number) => boolean) => [c - 1, c, c + 1].some(ok);
    const q = (n: number, k: number) => Math.floor((k * n) / 4);
    if (
      near(q(H, 2), (y) => dot(across(y), W)) &&
      near(q(W, 2), (x) => dot(down(x), H)) &&
      ring(across(q(H, 1)), W) &&
      ring(across(q(H, 3)), W) &&
      ring(down(q(W, 1)), H) &&
      ring(down(q(W, 3)), H)
    )
      return '⨀';
  }

  // κάθετο βέλος (↑ πρωτοβουλία): ψηλό και στενό, η μύτη (οι φαρδύτερες γραμμές) πάνω ή κάτω
  if (H >= 1.6 * W) {
    const top = rows.slice(0, Math.ceil(H / 3)).reduce((m, r) => Math.max(m, r.n), 0);
    const bottom = rows.slice(-Math.ceil(H / 3)).reduce((m, r) => Math.max(m, r.n), 0);
    const mid = rows[Math.floor(H / 2)].n;
    if (top > mid + 1 && top >= bottom) return '↑';
    if (bottom > mid + 1) return '↓';
    return null;
  }

  const isBar = rows.map((r) => r.maxRun >= 0.6 * W);
  const bars: Array<[number, number]> = [];
  for (let i = 0; i < H; i++) {
    if (!isBar[i]) continue;
    let j = i;
    while (j + 1 < H && isBar[j + 1]) j++;
    bars.push([i, j]);
    i = j;
  }
  // γραμμή «άξονα»: λίγα σκούρα pixel, κοντά στη μέση
  const centre = (W - 1) / 2;
  const axis = (i: number) => {
    const r = rows[i];
    if (!r || isBar[i] || r.n === 0 || r.n > Math.max(3, 0.34 * W)) return false;
    return Math.abs((r.first + r.last) / 2 - x0 - centre) <= 0.25 * W;
  };

  // οριζόντιο βέλος/βέλη: φαρδύ, μύτες στις άκρες έξω από τις γραμμές
  if (W >= 1.25 * H && bars.length >= 1 && bars.length <= 2) {
    const heads = (b: [number, number]) => {
      // σκούρα pixel σε γραμμές δίπλα στη γραμμή-άξονα του βέλους, αριστερά ή δεξιά
      let left = 0;
      let right = 0;
      for (let i = Math.max(0, b[0] - 3); i <= Math.min(H - 1, b[1] + 3); i++) {
        if (isBar[i]) continue;
        const r = rows[i];
        if (!r.n) continue;
        const mx = (r.first + r.last) / 2 - x0;
        if (mx > 0.6 * W) right++;
        else if (mx < 0.4 * W) left++;
      }
      return { left, right };
    };
    const hs = bars.map(heads);
    if (bars.length === 1 && hs[0].right >= 2 && hs[0].left === 0) return '→';
    if (bars.length === 1 && hs[0].left >= 2 && hs[0].right === 0) return '←';
    if (bars.length === 2 && ((hs[0].right >= 1 && hs[1].left >= 1) || (hs[0].left >= 1 && hs[1].right >= 1))) return '⇄';
  }

  // ∞ πάνω από γραμμές: αντιστάθμισμα (δύο ή περισσότερα σκούρα κομμάτια ανά γραμμή πάνω από τις γραμμές)
  const loops = (from: number, to: number) => {
    let n = 0;
    for (let i = from; i < to; i++) {
      let runs = 0;
      for (let x = x0, prev = false; x <= x1; x++) {
        const d = dark(x, y0 + i);
        if (d && !prev) runs++;
        prev = d;
      }
      if (runs >= 3) n++;
    }
    return n;
  };
  if (bars.length >= 1 && bars[0][0] >= 4 && loops(0, bars[0][0]) >= 2) return '©';
  // γραμμές πάνω από ∞: το ίδιο σύμβολο με το ∞ από κάτω (⯹, έτσι το σχεδιάζει η γραμματοσειρά του ChessBase). Το «=» είναι
  // στην κορυφή: τίποτα πάνω του, και ανάμεσα στις δύο μπάρες του μόνο κενές γραμμές ή η θολή άκρη τους (όχι «#»: τα πόδια
  // του περνούν τις μπάρες, και με ένα κομμάτι του διπλανού γλύφου στο περιθώριο μετρούσαν για θηλιές)
  const blank = (a: number, b: number) => a <= b && rows.slice(a, b + 1).every((r) => r.n === 0);
  const clear = (a: number, b: number) => a <= b && rows.slice(a, b + 1).every((r, k) => r.n === 0 || isBar[a + k - 1] || isBar[a + k + 1]);
  const top = bars.length >= 2 && bars[0][0] <= 1;
  const last = bars[bars.length - 1];
  if (top && clear(bars[0][1] + 1, bars[1][0] - 1) && last[1] <= H - 5 && loops(last[1] + 1, H) >= 2) return '⯹';
  // σε σάρωση χαμηλής ανάλυσης το ∞ είναι παχύ, και το πάνω και το κάτω μέρος των θηλιών του μετρούν κι αυτά για μπάρες:
  // τότε μετρούν οι θηλιές κάτω από το «=» (μόνο κενές γραμμές ανάμεσα στις μπάρες του και κενή γραμμή από κάτω)
  if (top && bars.length >= 3 && blank(bars[0][1] + 1, bars[1][0] - 1) && blank(bars[1][1] + 1, bars[1][1] + 1) && loops(bars[1][1] + 1, H) >= 2) return '⯹';

  // σύμβολα από «+» και γραμμές, από πάνω προς τα κάτω: P = γραμμή που τη διασχίζει ο άξονας (το «+»), B = σκέτη
  const seq = bars
    .map(([a, b]) => {
      const above = axis(a - 1) || axis(a - 2);
      const below = axis(b + 1) || axis(b + 2);
      return above && below ? 'P' : 'B';
    })
    .join('');
  // ο άξονας πρέπει να εξηγεί όλα τα υπόλοιπα σκούρα pixel (αλλιώς δεν είναι τέτοιο σύμβολο, π.χ. γράμμα)
  // (οι γραμμές ακριβώς πάνω/κάτω από μια μπάρα είναι η θολή άκρη της: επιτρέπονται)
  const fringe = (i: number) => isBar[i - 1] || isBar[i + 1];
  const stray = rows.some((r, i) => r.n > 0 && !isBar[i] && !axis(i) && !fringe(i));
  if (stray) return null;
  // «=» είναι μόνο οι δύο γραμμές: με άξονα ανάμεσα ή γύρω τους (π.χ. οι πλευρές ενός □) όχι
  if (seq === 'BB' && rows.some((_, i) => axis(i) && !fringe(i))) return null;
  return { PB: '±', BP: '∓', PBB: '⩲', BBP: '⩱', BB: '=', P: '+' }[seq] ?? null;
}
