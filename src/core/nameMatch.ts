/**
 * Λεξικό ονομάτων παικτών για την «Κεφαλίδα» της προβολής PDF: μια λίστα «Επώνυμο, Όνομα» ανά γραμμή (π.χ. οι παίκτες
 * μιας μεγάλης βάσης, ένας ανά γραμμή, με επαναλήψεις) γίνεται ευρετήριο με κλειδί το επώνυμο, και το όνομα που
 * διαβάστηκε από το βιβλίο βρίσκει εκεί την πλήρη μορφή του («Euwe, M.» → «Euwe, Max») ή διορθώνεται από λάθη ανάγνωσης
 * («Kcres» → «Keres», «Kasparnv» → «Kasparov»). Χωρίς εξαρτήσεις και χωρίς αρχεία: ο server διαβάζει τη λίστα.
 */

import { notNameWord, playerName } from './headerSnip.ts';

/** πρώτη λέξη πολλών ονομάτων τόπων («San Remo», «Monte Carlo», «Bad Nauheim», «New York», «Mar del Plata») */
const PLACE_START_RE = /^(?:san|santa|santo|s[ãa]o|saint|sankt|st\.?|monte|mont|mar|las|los|la|le|el|new|bad|port|porto|puerto|fort|grand|north|south|east|west|nord|s[üu]d|ost|lake|cape)$/i;

/** Ένας παίκτης του λεξικού: πόσες φορές βρέθηκε στη λίστα (όλες οι γραφές του μαζί). */
export interface NamePerson {
  display: string;
  /** κλειδί του μικρού ονόματος (μόνο γράμματα, πεζά) */
  given: string;
  /** τα αρχικά του μικρού ονόματος («Jose Raul» → «jr») */
  initials: string;
  count: number;
}

export interface NameIndex {
  /** κλειδί επωνύμου → οι παίκτες του, πιο συχνός πρώτος */
  surnames: Map<string, NamePerson[]>;
  /** κλειδί με τα συχνά λάθη ανάγνωσης ενωμένα (rn/m, cl/d, l/i, 0/o) → κλειδιά επωνύμων */
  ocr: Map<string, string[]>;
  /** κλειδιά επωνύμων ανά μήκος (για την προσεγγιστική αναζήτηση) */
  byLength: string[][];
  /** πόσοι παίκτες */
  size: number;
}

export interface NameMatch {
  /** το όνομα όπως ζητήθηκε */
  query: string;
  /** η καλύτερη αντιστοιχία του λεξικού */
  best: string;
  /** ασφαλής αντιστοιχία: αντικαθιστά μόνη της το όνομα που διαβάστηκε */
  auto: boolean;
  /** οι προτάσεις, καλύτερη πρώτη (ως 8) */
  suggestions: string[];
}

const FOLD: Record<string, string> = { ß: 'ss', ø: 'o', æ: 'ae', œ: 'oe', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };

/** Κλειδί ονόματος: μόνο γράμματα, πεζά, χωρίς τόνους («Nimzowitsch», «Nimzowitsch-», «NIMZOWITSCH» → «nimzowitsch»). */
export function nameKey(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[ßøæœłđðþı]/g, (c) => FOLD[c] ?? c)
    .replace(/0/g, 'o')
    .replace(/1/g, 'l')
    .replace(/5/g, 's')
    .replace(/[^\p{L}]/gu, '');
}

/** Το κλειδί με τα συχνά λάθη ανάγνωσης ενωμένα: rn→m, cl→d, vv→w, l→i. */
export function ocrKey(key: string): string {
  return key.replace(/cl/g, 'd').replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/l/g, 'i');
}

const INITIALS_ONLY_RE = /^(?:\p{L}{1,2}\.?[\s.-]*){1,3}$/u;

/** Αν το μικρό όνομα είναι μόνο αρχικά («M.», «T.A.», «MK», «Kir.» όχι). */
function initialsOnly(given: string): boolean {
  const t = given.trim();
  if (!t) return false;
  // («MK», «AF.»: κεφαλαία χωρίς τελείες· «Al», «Bo» είναι ονόματα)
  if (/^\p{Lu}{1,3}\.?$/u.test(t)) return t.replace('.', '').length === 1 || t === t.toUpperCase();
  return INITIALS_ONLY_RE.test(t) && t.split(/[\s.-]+/).filter(Boolean).every((w) => w.length === 1 || /^\p{Lu}{2}$/u.test(w));
}

/** Τα αρχικά ενός μικρού ονόματος: «Jose Raul» → «jr», «T.A.» → «ta», «MK» → «mk». */
function initialsOf(given: string): string {
  const t = given.trim();
  if (/^\p{Lu}{2,3}\.?$/u.test(t)) return nameKey(t);
  return t
    .split(/[\s.-]+/)
    .filter(Boolean)
    .map((w) => nameKey(w)[0] ?? '')
    .join('');
}

/** Μία γραμμή της λίστας: «Euwe, Max», «Aagaard,Jacob», «Euwe» (μόνο επώνυμο)· null για ομάδες και τόπους χωρίς κόμμα. */
export function parseNameLine(line: string): { surname: string; given: string } | null {
  const t = line.replace(/^﻿/, '').replace(/[?*]+$/, '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 80 || /\d/.test(t)) return null;
  const c = t.indexOf(',');
  if (c < 0) return /^\p{Lu}[\p{L}'’-]+$/u.test(t) ? { surname: t, given: '' } : null;
  const surname = t.slice(0, c).trim();
  const given = t.slice(c + 1).replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  return surname && /\p{L}/u.test(surname) ? { surname, given } : null;
}

/** Το ευρετήριο από τις γραμμές της λίστας (οι επαναλήψεις μετρούν: ο πιο συχνός παίκτης προτείνεται πρώτος). */
export function buildNameIndex(lines: Iterable<string>): NameIndex {
  // επώνυμο → (επώνυμο|όνομα) → γραφή → πλήθος
  const groups = new Map<string, Map<string, Map<string, number>>>();
  for (const line of lines) {
    const e = parseNameLine(line);
    if (!e) continue;
    const sk = nameKey(e.surname);
    if (sk.length < 2) continue;
    const display = e.given ? `${e.surname}, ${e.given}` : e.surname;
    const pk = initialsOnly(e.given) ? `#${initialsOf(e.given)}` : nameKey(e.given);
    let people = groups.get(sk);
    if (!people) groups.set(sk, (people = new Map()));
    let spellings = people.get(pk);
    if (!spellings) people.set(pk, (spellings = new Map()));
    spellings.set(display, (spellings.get(display) ?? 0) + 1);
  }
  const surnames = new Map<string, NamePerson[]>();
  const ocr = new Map<string, string[]>();
  const byLength: string[][] = [];
  let size = 0;
  for (const [sk, people] of groups) {
    const list: NamePerson[] = [];
    for (const [pk, spellings] of people) {
      let display = '';
      let count = 0;
      let top = 0;
      for (const [d, n] of spellings) {
        count += n;
        if (n > top || (n === top && d.normalize('NFD').length > display.normalize('NFD').length)) [display, top] = [d, n];
      }
      const given = display.includes(',') ? display.slice(display.indexOf(',') + 1).trim() : '';
      list.push({ display, given: pk.startsWith('#') ? '' : pk, initials: pk.startsWith('#') ? pk.slice(1) : initialsOf(given), count });
    }
    // μόνο αρχικά («Euwe, M»): μέσα στον μοναδικό παίκτη με πλήρες όνομα και ίδια αρχικά· μόνο επώνυμο: φεύγει όταν
    // υπάρχουν παίκτες με όνομα
    const full = list.filter((p) => p.given);
    const kept = list.filter((p) => {
      if (p.given) return true;
      if (!p.initials) return full.length === 0;
      const same = full.filter((f) => f.initials.startsWith(p.initials));
      if (same.length !== 1) return true;
      same[0].count += p.count;
      return false;
    });
    kept.sort((a, b) => b.count - a.count);
    surnames.set(sk, kept);
    size += kept.length;
    const ok = ocrKey(sk);
    const o = ocr.get(ok);
    if (o) o.push(sk);
    else ocr.set(ok, [sk]);
    (byLength[sk.length] ??= []).push(sk);
  }
  return { surnames, ocr, byLength, size };
}

/** Απόσταση Damerau–Levenshtein (εναλλαγή γειτονικών) με όριο: `max + 1` μόλις ξεπεράσει το όριο. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

/** Πόσα λάθη ανεκτά σε επώνυμο αυτού του μήκους. */
const tolerance = (len: number) => (len >= 8 ? 2 : len >= 4 ? 1 : 0);

/** Τα επώνυμα του λεξικού για ένα κλειδί: ίδιο (0), ίδιο με ενωμένα τα λάθη ανάγνωσης (0.5), ή κοντινό (1, 2). */
function surnameCandidates(index: NameIndex, key: string, fuzzy: boolean): Array<{ key: string; dist: number }> {
  if (!fuzzy) {
    if (index.surnames.has(key)) return [{ key, dist: 0 }];
    return (index.ocr.get(ocrKey(key)) ?? []).map((k) => ({ key: k, dist: 0.5 }));
  }
  // (όλα τα κοντινά, και όταν το ίδιο το κλειδί υπάρχει: ένα λάθος ανάγνωσης μπορεί να είναι κι αυτό στη λίστα)
  const out: Array<{ key: string; dist: number }> = [];
  const ocrSame = new Set(index.ocr.get(ocrKey(key)) ?? []);
  const max = tolerance(key.length);
  for (let len = Math.max(2, key.length - max); len <= key.length + max; len++) {
    for (const k of index.byLength[len] ?? []) {
      const d = k === key ? 0 : ocrSame.has(k) ? 0.5 : editDistance(key, k, max);
      if (d <= max) out.push({ key: k, dist: d });
    }
  }
  return out;
}

/** Πόσο ταιριάζει το μικρό όνομα που διαβάστηκε με του παίκτη (0: ίδιο … 3: άλλο). */
function givenScore(qGiven: string, p: NamePerson): number {
  // (χωρίς όνομα: προτιμώνται οι παίκτες με πλήρες όνομα)
  if (!qGiven.trim()) return p.given ? 0.5 : 0.75;
  if (initialsOnly(qGiven)) {
    const q = initialsOf(qGiven);
    return p.initials.startsWith(q) || (p.initials && q.startsWith(p.initials)) ? 0 : 3;
  }
  const q = nameKey(qGiven);
  if (!p.given) return p.initials && q.startsWith(p.initials[0]) ? 1 : 3;
  if (p.given === q) return 0;
  if (Math.min(p.given.length, q.length) >= 3 && (p.given.startsWith(q) || q.startsWith(p.given))) return 0.5;
  // («Jose Raul» και «Jose»: το πρώτο όνομα)
  if (p.given.startsWith(nameKey(qGiven.split(/\s+/)[0] ?? '')) && nameKey(qGiven.split(/\s+/)[0] ?? '').length >= 3) return 0.5;
  return editDistance(q, p.given, tolerance(q.length)) <= tolerance(q.length) ? 1 : 3;
}

/**
 * Το όνομα («Επώνυμο, Όνομα», όπως το δίνει η «Κεφαλίδα») στο λεξικό. Δοκιμάζει και άλλες διαιρέσεις του ονόματος
 * (επώνυμο με δύο λέξεις, ανάποδη σειρά «Polgar Judit»), γιατί το βιβλίο δεν λέει ποιο είναι το επώνυμο.
 */
export function matchName(index: NameIndex, query: string): NameMatch {
  const none: NameMatch = { query, best: '', auto: false, suggestions: [] };
  const q = query.replace(/\s+/g, ' ').trim();
  if (!q || /^(?:NN|N\.N\.|\?)$/i.test(q)) return none;
  const c = q.indexOf(',');
  const surname = (c < 0 ? q : q.slice(0, c)).trim();
  const given = c < 0 ? '' : q.slice(c + 1).trim();
  const words = [...given.split(' '), ...surname.split(' ')].filter((w) => w && !initialsOnly(w));
  const splits: Array<{ surname: string; given: string; penalty: number }> = [{ surname, given, penalty: 0 }];
  if (words.length >= 2 && words.length <= 4) {
    // (όλο επώνυμο: «Vallejo Pons»· ανάποδα: «Polgar, Judit» από «Judit, Polgar»· το τελευταίο μέρος ως όνομα)
    splits.push({ surname: words.join(' '), given: initialsOnly(given) ? given : '', penalty: 0.5 });
    if (given && !initialsOnly(given)) splits.push({ surname: given, given: surname, penalty: 1 });
    for (let k = 1; k < words.length; k++) splits.push({ surname: words.slice(0, k).join(' '), given: words.slice(k).join(' '), penalty: 0.75 });
  }
  const scored = new Map<string, { display: string; score: number; dist: number; count: number }>();
  const add = (fuzzy: boolean) => {
    for (const s of splits) {
      const key = nameKey(s.surname);
      if (key.length < 2) continue;
      for (const cand of surnameCandidates(index, key, fuzzy)) {
        for (const p of index.surnames.get(cand.key) ?? []) {
          const score = cand.dist * 2 + givenScore(s.given, p) + s.penalty;
          const old = scored.get(p.display);
          if (!old || score < old.score) scored.set(p.display, { display: p.display, score, dist: cand.dist, count: p.count });
        }
      }
    }
  };
  add(false);
  // (προσεγγιστικά μόνο όταν καμία διαίρεση δεν βρέθηκε καλά όπως είναι)
  if (![...scored.values()].some((s) => s.score <= 1)) add(true);
  const ranked = [...scored.values()].filter((s) => s.score < 5).sort((a, b) => a.score - b.score || b.count - a.count);
  if (!ranked.length) return none;
  const [best, second] = ranked;
  // μόνο επώνυμο, και ένας μόνο παίκτης του λεξικού το έχει (όπως γράφτηκε ή με λάθος του OCR): αυτός
  const sole = given ? null : soleBearer(index, surname);
  if (sole) return { query, best: sole.display, auto: true, suggestions: [sole.display] };
  // ασφαλές: με όνομα ή αρχικά (μόνο επώνυμο με πολλούς παίκτες: μόνο προτάσεις), επώνυμο ίδιο ή με ένα λάθος,
  // όνομα που ταιριάζει, και κανένας άλλος τόσο κοντά (ή πολύ πιο σπάνιος)
  const auto =
    Boolean(given) &&
    best.dist <= 1 &&
    best.score - best.dist * 2 <= 0.5 &&
    (!second || second.score >= best.score + 1 || (second.score === best.score && best.count >= 10 * second.count && best.count >= 5));
  // (οι προτάσεις: όσες δεν είναι πολύ χειρότερες από την καλύτερη)
  const close = ranked.filter((s) => s.score <= best.score + 1.5);
  return { query, best: best.display, auto, suggestions: close.slice(0, 8).map((s) => s.display) };
}

/**
 * Ο μόνος παίκτης του λεξικού με αυτό το επώνυμο (ίδιο, ή με τα συνηθισμένα λάθη του OCR), με μικρό όνομα· null αν είναι
 * κανένας ή πολλοί. Τα βιβλία συχνά γράφουν μόνο επώνυμα («Schlechter» → «Schlechter, Carl»).
 */
function soleBearer(index: NameIndex, surname: string): NamePerson | null {
  const key = nameKey(surname);
  if (key.length < 3) return null;
  const people = surnameCandidates(index, key, false)
    .flatMap((c) => index.surnames.get(c.key) ?? [])
    .filter((p) => p.given);
  return people.length === 1 ? people[0] : null;
}

/**
 * Μια γραμμή με δύο παίκτες χωρίς το διαχωριστικό τους («Max Euwe Paul Keres»: το OCR έχασε την παύλα). Δοκιμάζεται κάθε
 * σημείο κοπής· γίνεται δεκτό μόνο όταν και τα δύο μισά είναι σίγουρα («auto») στο λεξικό, και κρατιέται το πιο κοντινό.
 */
export function splitPair(index: NameIndex, line: string): { white: NameMatch; black: NameMatch } | null {
  const words = line.replace(/\s+/g, ' ').trim().split(' ');
  if (words.length < 2 || words.length > 8 || /\d/.test(line)) return null;
  let best: { white: NameMatch; black: NameMatch; score: number } | null = null;
  for (let k = 1; k < words.length; k++) {
    // (μισό με μία λέξη, μόνο επώνυμο: στο surnamePair, με τους ελέγχους του για τόπους και ετικέτες)
    if (k === 1 || k === words.length - 1) continue;
    const white = matchName(index, playerName(words.slice(0, k).join(' ')));
    if (!white.auto) continue;
    const black = matchName(index, playerName(words.slice(k).join(' ')));
    if (!black.auto) continue;
    // (προτιμάται η κοπή όπου τα μισά διαβάστηκαν πιο κοντά στο λεξικό, δηλαδή με λιγότερες διορθώσεις)
    const score = Number(white.best !== white.query) + Number(black.best !== black.query);
    if (!best || score < best.score) best = { white, black, score };
  }
  if (best) return { white: best.white, black: best.black };
  return words.length === 2 ? surnamePair(index, words[0], words[1], line) : null;
}

/**
 * «Rubinstein Schlechter»: δύο λέξεις, καθεμιά επώνυμο του λεξικού όπως είναι (ή με λάθος ανάγνωσης, «Spielrnann»), και
 * όλη η γραμμή δεν είναι ένας παίκτης («Paul Keres»). Τα βιβλία συχνά γράφουν μόνο επώνυμα· το μικρό όνομα δεν είναι
 * βέβαιο, οπότε `auto` μένει false: `query` είναι το επώνυμο του λεξικού και οι προτάσεις οι παίκτες του.
 */
function surnamePair(index: NameIndex, a: string, b: string, line: string): { white: NameMatch; black: NameMatch } | null {
  // (όχι «White Rubinstein», «Baden Baden», «San Sebastian», «Monte Carlo»: τόποι χωρίς χρονιά μοιάζουν με δύο επώνυμα)
  if (notNameWord(a) || notNameWord(b) || nameKey(a) === nameKey(b) || PLACE_START_RE.test(a)) return null;
  if (matchName(index, playerName(line)).auto) return null;
  const one = (w: string): NameMatch | null => {
    if (!/^\p{Lu}/u.test(w)) return null;
    const key = nameKey(w);
    if (key.length < 3) return null;
    const people = surnameCandidates(index, key, false).flatMap((c) => index.surnames.get(c.key) ?? []);
    if (!people.length) return null;
    people.sort((x, y) => y.count - x.count);
    const surname = people[0].display.split(',')[0].trim();
    // (ένας μόνο παίκτης με αυτό το επώνυμο: το πλήρες όνομά του)
    const sole = soleBearer(index, w);
    if (sole) return { query: surname, best: sole.display, auto: true, suggestions: [sole.display] };
    return { query: surname, best: people[0].display, auto: false, suggestions: people.slice(0, 8).map((p) => p.display) };
  };
  const white = one(a);
  const black = white && one(b);
  return white && black ? { white, black } : null;
}
