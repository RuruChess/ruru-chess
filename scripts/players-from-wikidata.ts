// Το ενσωματωμένο λεξικό ονομάτων της «Κεφαλίδας» (src/data/players.txt) από το Wikidata (CC0): οι άνθρωποι με
// επάγγελμα «σκακιστής» (Q10873124) ή με κωδικό FIDE (P1440), «Επώνυμο, Όνομα» ανά γραμμή, οι πιο γνωστοί πρώτοι
// (πλήθος άρθρων Wikipedia), ώστε στις προτάσεις του ίδιου επωνύμου να έρχεται πρώτος ο πιο γνωστός παίκτης.
//
// Και άλλες γραφές του επωνύμου (ετικέτες άλλων γλωσσών με λατινικά, ψευδώνυμα: «Gashimov» για τον «Hashimov»), γιατί
// τα βιβλία μεταγράφουν τα ονόματα με πολλούς τρόπους.
//
//   node scripts/players-from-wikidata.ts              (κατεβάζει, ~7 MB, και γράφει src/data/players.txt)
//   node scripts/players-from-wikidata.ts --from <φάκελος>   (από αποθηκευμένες απαντήσεις: <όνομα>.csv)
//   node scripts/players-from-wikidata.ts --save <φάκελος>   (κρατά και τις απαντήσεις)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { playerName } from '../src/core/headerSnip.ts';
import { nameKey } from '../src/core/nameMatch.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'src', 'data', 'players.txt');
const ENDPOINT = 'https://query.wikidata.org/sparql';

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const from = arg('--from');
const save = arg('--save');

// (μία ερώτηση για όλα ξεπερνά το όριο των 60 s της υπηρεσίας: ανά πηγή και ανά πεδίο)
const SETS = { occ: 'wdt:P106 wd:Q10873124', fide: 'wdt:P1440 []' };
const LANGS = 'FILTER(LANG(?x) IN ("en", "mul"))';
const QUERIES: Record<string, string> = {};
for (const [k, set] of Object.entries(SETS)) {
  QUERIES[`l-${k}`] = `SELECT ?p ?x ?lang WHERE { ?p ${set} . ?p rdfs:label ?x ${LANGS} BIND(LANG(?x) AS ?lang) }`;
  QUERIES[`f-${k}`] = `SELECT ?p ?x WHERE { ?p ${set} . ?p wdt:P734 ?f . ?f rdfs:label ?x ${LANGS} }`;
  QUERIES[`s-${k}`] = `SELECT ?p ?x WHERE { ?p ${set} . ?p wikibase:sitelinks ?x }`;
  QUERIES[`a-${k}`] = `SELECT ?p ?x WHERE { ?p ${set} . ?p skos:altLabel ?x FILTER(LANG(?x) = "en") }`;
  // (άλλες γλώσσες, μόνο όσων έχουν άρθρο σε δύο τουλάχιστον Wikipedia: αλλιώς η απάντηση γίνεται πολύ μεγάλη)
  QUERIES[`o-${k}`] =
    `SELECT ?p ?x WHERE { ?p ${set} . ?p wikibase:sitelinks ?s FILTER(?s >= 2) ?p rdfs:label ?en FILTER(LANG(?en) = "en") ` +
    `?p rdfs:label ?x FILTER(LANG(?x) IN ("de", "fr", "es", "it", "nl", "pt", "pl", "cs", "hu", "sv", "da", "tr", "az", "hr", "sl")) ` +
    `FILTER(STR(?x) != STR(?en)) }`;
}
QUERIES.f2 = `SELECT ?p ?x WHERE { { ?p ${SETS.occ} } UNION { ?p ${SETS.fide} } ?p wdt:P1950 ?f . ?f rdfs:label ?x ${LANGS} }`;

/** Οι γραμμές ενός CSV (με εισαγωγικά), χωρίς την επικεφαλίδα. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.slice(1);
}

async function rows(name: string): Promise<string[][]> {
  if (from) return parseCsv(fs.readFileSync(path.join(from, `${name}.csv`), 'utf8'));
  const url = `${ENDPOINT}?query=${encodeURIComponent(QUERIES[name])}`;
  const res = await fetch(url, { headers: { Accept: 'text/csv', 'User-Agent': 'ruru-chess-players-script/1.0' } });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const text = await res.text();
  if (save) fs.writeFileSync(path.join(save, `${name}.csv`), text);
  console.log(`${name}: ${text.length} bytes`);
  return parseCsv(text);
}

const id = (u: string) => u.replace('http://www.wikidata.org/entity/', '');
const LATIN = /^[\p{Script=Latin}\s.'’-]+$/u;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

if (save) fs.mkdirSync(save, { recursive: true });
/** ετικέτα ανά άνθρωπο (αγγλική, αλλιώς «mul») */
const labels = new Map<string, string>();
const group = (into: Map<string, Set<string>>, p: string, v: string) => into.set(id(p), (into.get(id(p)) ?? new Set()).add(v));
for (const k of Object.keys(SETS)) {
  for (const [p, label, lang] of await rows(`l-${k}`)) if (lang === 'en' || !labels.has(id(p))) labels.set(id(p), label);
}
const families = new Map<string, Set<string>>();
for (const k of Object.keys(SETS)) for (const [p, f] of await rows(`f-${k}`)) group(families, p, f);
const seconds = new Map<string, Set<string>>();
for (const [p, f] of await rows('f2')) group(seconds, p, f);
const links = new Map<string, number>();
for (const k of Object.keys(SETS)) for (const [p, s] of await rows(`s-${k}`)) links.set(id(p), Number(s));
const variants = new Map<string, Set<string>>();
for (const k of Object.keys(SETS)) for (const name of [`a-${k}`, `o-${k}`]) for (const [p, v] of await rows(name)) group(variants, p, v);

/** «Επώνυμο, Όνομα» από την ετικέτα και το επώνυμο του Wikidata (αλλιώς όπως η «Κεφαλίδα» διαβάζει ένα όνομα). */
function entry(q: string, raw: string): string {
  // («… (chess player)», «… Jr.»: χωρίς διευκρινίσεις και επιθήματα)
  const label = raw
    .replace(/\s+/g, ' ')
    .replace(/\s*\(.*\)\s*$/, '')
    .replace(/,?\s+(?:Jr\.?|Sr\.?|III|II)$/i, '')
    .trim();
  if (!label || !LATIN.test(label) || /[\d,]/.test(label)) return '';
  const fam = [...(families.get(q) ?? [])].filter((f) => LATIN.test(f));
  if (fam.length === 1) {
    let f = fam[0].trim();
    // (δεύτερο επώνυμο, «Vallejo Pons»: μαζί με το πρώτο όταν ακολουθεί στην ετικέτα)
    const second = [...(seconds.get(q) ?? [])].filter((x) => LATIN.test(x));
    if (second.length === 1 && new RegExp(`(^|\\s)${escape(`${f} ${second[0]}`)}(?=\\s|$)`).test(label)) f = `${f} ${second[0]}`;
    const m = new RegExp(`(^|\\s)${escape(f)}(?=\\s|$)`).exec(label);
    if (m) {
      const given = `${label.slice(0, m.index)} ${label.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim();
      if (given) return `${f}, ${given}`;
    }
  }
  const n = playerName(label);
  return n.includes(',') ? n : '';
}

const surnameKey = (line: string) => nameKey(line.slice(0, line.indexOf(',')));
/** η γραμμή του ανθρώπου και μία για κάθε άλλη γραφή του επωνύμου του */
function entries(q: string, label: string): string[] {
  const main = entry(q, label);
  if (!main) return [];
  const keys = new Set([surnameKey(main)]);
  const out = [main];
  for (const v of [...(variants.get(q) ?? [])].sort()) {
    const e = entry(q, v);
    if (e && !keys.has(surnameKey(e))) {
      keys.add(surnameKey(e));
      out.push(e);
    }
  }
  return out;
}

const out = [...labels]
  .flatMap(([q, label]) => entries(q, label).map((line) => ({ line, links: links.get(q) ?? 0 })))
  .sort((a, b) => b.links - a.links || a.line.localeCompare(b.line));
const lines = [...new Set(out.map((e) => e.line))];
fs.writeFileSync(OUT, `${lines.join('\n')}\n`);
console.log(`${labels.size} people, ${lines.length} lines -> ${path.relative(ROOT, OUT)}`);
