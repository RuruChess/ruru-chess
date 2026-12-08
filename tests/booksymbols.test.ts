import { describe, expect, it } from 'vitest';
import { symbolOf } from '../src/server/books/symbols.ts';

/** Εικόνα από σχέδιο: «#» μαύρο, «+» γκρι (αντιστροφή άκρης), «.» ανοιχτό γκρι, κενό λευκό. */
const bmp = (art: string) => {
  const lines = art.replace(/^\n/, '').replace(/\n\s*$/, '').split('\n');
  const w = Math.max(...lines.map((l) => l.length));
  const h = lines.length;
  const px = new Uint8Array(w * h).fill(255);
  lines.forEach((l, y) => [...l].forEach((c, x) => (px[y * w + x] = c === '#' ? 30 : c === '+' ? 120 : c === '.' ? 190 : 255)));
  return { w, h, px };
};

describe('σύμβολα αξιολόγησης ως εικόνες', () => {
  it('±, ∓, ⩲, ⩱, =', () => {
    const plus = '     .#.    \n     .#.    \n     .#.    \n     .#.    \n';
    const stem = '     .#.    \n     .#.    \n     .#.    \n     .#.    \n';
    const bar = '++#########+\n';
    expect(symbolOf(bmp(plus + bar + stem + bar))).toBe('±');
    expect(symbolOf(bmp(bar + stem + bar + stem))).toBe('∓');
    expect(symbolOf(bmp(plus + bar + stem + bar + '            \n' + bar))).toBe('⩲');
    expect(symbolOf(bmp(bar + '            \n' + bar + ' .+..++.....\n' + stem + bar + '..+..+#+.+..\n' + stem))).toBe('⩱');
    expect(symbolOf(bmp('            \n' + bar + '            \n' + bar + '            \n'))).toBe('=');
  });

  it('βέλη, αντιστάθμισμα, μοναδική κίνηση, γεμάτο τετράγωνο', () => {
    expect(
      symbolOf(
        bmp(`
           +#.
            +#+
.............+##+
#################
+++++++++++++###+
            .##+
           .#+   `),
      ),
    ).toBe('→');
    expect(
      symbolOf(
        bmp(`
   ++
  .##.
  +##+
 +####+
   ++
   ++
   ++
   ++
   ++
   ++
   ++
   ++
   ++   `),
      ),
    ).toBe('↑');
    expect(
      symbolOf(
        bmp(`
         +
         +#.
.+++++++++##+
.############.
    .     #+
  +#     +.
+##..........
#############
 +#.
   +.         `),
      ),
    ).toBe('⇄');
    expect(
      symbolOf(
        bmp(`
  +##+   +##+.
 +#++##.+##..+.
++    .###   .+
+.    .##     #
+.    +#+     #
++   +###.   .+
 #..+##.+#+.+#.
 .++#+.  .+#+.

.#############+
 +++++++++++++.


 #############+
 +#+++#++++#++.`),
      ),
    ).toBe('©');
    expect(
      symbolOf(
        bmp(`
.###########.
.+        .##
.+        .##.
.+        .##.
.+        .##.
.+        .##.
.+        .##.
.+        .##.
.#++++++++###.
 ############.
  +++++++++++.`),
      ),
    ).toBe('□');
    expect(symbolOf(bmp('#########\n'.repeat(9)))).toBeNull();
  });

  // σχέδιο από συνάρτηση: (x, y) από το κέντρο της εικόνας → μαύρο ή όχι
  const draw = (w: number, h: number, ink: (x: number, y: number) => boolean) =>
    bmp(Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (ink(x - (w - 1) / 2, y - (h - 1) / 2) ? '#' : ' ')).join('')).join('\n'));
  const ring = (x: number, y: number, r: number, t: number) => Math.hypot(x, y) <= r && Math.hypot(x, y) > r - t;

  it('από σάρωση: □ με παχιές πλευρές, ⨀, «=» πάνω από «∞»', () => {
    // □ σε σάρωση: 40×40 με πλευρές 3 pixel (έβγαινε «=»)· και με κάτι στη μέση όχι
    const box = (n: number, t: number) => (x: number, y: number) => Math.max(Math.abs(x), Math.abs(y)) > (n - 1) / 2 - t;
    expect(symbolOf(draw(40, 40, box(40, 3)))).toBe('□');
    expect(symbolOf(draw(40, 40, (x, y) => box(40, 3)(x, y) || (Math.abs(x) < 2 && Math.abs(y) < 12)))).toBeNull();
    // ⨀: κύκλος με τελεία στο κέντρο
    expect(symbolOf(draw(38, 38, (x, y) => ring(x, y, 18.5, 6) || Math.hypot(x, y) <= 3.5))).toBe('⨀');
    expect(symbolOf(draw(20, 20, (x, y) => ring(x, y, 9.5, 2.5) || Math.hypot(x, y) <= 2))).toBe('⨀');
    // όχι: κύκλος χωρίς τελεία ή με λεκέ, ⊕, ⊗, ⊘, ◎
    expect(symbolOf(draw(38, 38, (x, y) => ring(x, y, 18.5, 6)))).not.toBe('⨀');
    expect(symbolOf(draw(38, 38, (x, y) => ring(x, y, 18.5, 6) || Math.hypot(x, y) < 0.8))).not.toBe('⨀');
    expect(symbolOf(draw(38, 38, (x, y) => ring(x, y, 18.5, 4) || ((Math.abs(x) < 2 || Math.abs(y) < 2) && Math.hypot(x, y) < 16)))).not.toBe('⨀');
    expect(symbolOf(draw(38, 38, (x, y) => ring(x, y, 18.5, 4) || (Math.abs(Math.abs(x) - Math.abs(y)) < 2 && Math.hypot(x, y) < 16)))).not.toBe('⨀');
    expect(symbolOf(draw(38, 38, (x, y) => ring(x, y, 18.5, 4) || (Math.abs(x + y) < 2 && Math.hypot(x, y) < 16)))).not.toBe('⨀');
    expect(symbolOf(draw(38, 38, (x, y) => ring(x, y, 18.5, 4) || ring(x, y, 9, 3)))).not.toBe('⨀');
    // ⯹: δύο γραμμές πάνω από ∞ (δύο κύκλοι που ακουμπούν)· το ∞ πάνω από τις γραμμές μένει ©
    const bars = (y: number) => (y >= -18 && y < -15) || (y >= -10 && y < -7);
    const inf = (x: number, y: number) => ring(x + 6.5, y - 9, 7, 3) || ring(x - 6.5, y - 9, 7, 3);
    expect(symbolOf(draw(28, 37, (x, y) => bars(y) || inf(x, y)))).toBe('⯹');
    expect(symbolOf(draw(28, 37, (x, y) => bars(-y) || inf(x, -y)))).toBe('©');
    // όχι: «=» πάνω από «o» (ένας κύκλος: δύο κομμάτια ανά γραμμή)
    expect(symbolOf(draw(28, 37, (x, y) => bars(y) || ring(x, y - 9, 8, 3)))).not.toBe('⯹');
  });
});
