/**
 * New user guide: small popovers next to buttons and pages the first time each section of the app
 * opens (Databases, Friends, Board, Train, Openings, Bots, Play with Friend, Shared Analysis,
 * Watch Live, Opponent Prep, OTB Tournaments, Books). Targets have `data-guide="…"`; a tip only
 * appears when its target is visible (active tab, no open dialog). Seen tips are saved in settings
 * (`ui.guide`); clicking "?" in the top bar resets and shows them again.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { L } from '../i18n.ts';
import { useApp } from '../store.ts';
import { setUiLater } from '../tactics/store.ts';

interface Step {
  /** where it points: the first visible selector */
  at: string[];
  title: () => string;
  text: () => string;
}

interface Topic {
  id: string;
  /** when active: while this element is visible */
  when: string;
  steps: Step[];
}

export interface GuideState {
  seen?: string[];
  off?: boolean;
}

const g = (name: string) => `[data-guide="${name}"]`;

const TOPICS: Topic[] = [
  {
    id: 'welcome',
    when: g('new-db'),
    steps: [
      {
        at: [g('new-db')],
        title: () => L('Καλώς ήρθες στο Ruru!', 'Welcome to Ruru!'),
        text: () =>
          L(
            'Ξεκίνα από εδώ: η «Νέα βάση» φτιάχνει μια νέα τοπική βάση του Ruru στον υπολογιστή σου (όχι αρχείο ChessBase), π.χ. για τις παρτίδες ή το ρεπερτόριό σου. Έτοιμα αρχεία (PGN, .cbh, .cbv, .si4, .si5, .hce) ανοίγουν με το «Άνοιγμα αρχείου».',
            'Start here: “New database” creates a new local Ruru database on your computer (not a ChessBase file), e.g. for your games or repertoire. Existing files (PGN, .cbh, .cbv, .si4, .si5, .hce) open with “Open file”.',
          ),
      },
      {
        at: [g('new-game')],
        title: () => L('Νέα παρτίδα', 'New game'),
        text: () =>
          L(
            'Ανοίγει μια άδεια σκακιέρα: παίζεις ή αναλύεις κινήσεις, με τη μηχανή αν θέλεις, και στο τέλος την αποθηκεύεις σε όποια βάση θέλεις.',
            'Opens an empty board: play or analyse moves, with the engine if you like, and save the game to any database when you are done.',
          ),
      },
      {
        at: [g('quick-search')],
        title: () => L('Γρήγορη αναζήτηση', 'Quick search'),
        text: () =>
          L(
            'Ψάχνεις παίκτη, άνοιγμα ή θέση ταυτόχρονα σε όλες τις βάσεις σου και ανοίγεις κατευθείαν τις παρτίδες.',
            'Search for a player, opening or position across all your databases at once and jump straight to the games.',
          ),
      },
      {
        at: [g('friends'), g('friends-toggle')],
        title: () => L('Φίλοι και ομάδες', 'Friends & teams'),
        text: () =>
          L(
            'Φτιάξε προαιρετικό λογαριασμό (χωρίς email/κωδικό, 16+) για μόνιμη λίστα φίλων και ομάδες μελέτης: βλέπεις ποιος είναι online, κάνετε chat, μοιράζεστε αρχεία PGN και στέλνετε προσκλήσεις με ένα κλικ για παιχνίδι ή κοινή ανάλυση.',
            'Create an optional account (no email/password, 16+) for a permanent friends list and study teams: see who is online, chat, share PGN files and send one-click invites to play or analyse together.',
          ),
      },
      {
        at: [g('tab-tactics')],
        title: () => L('Όλες οι λειτουργίες', 'All features'),
        text: () =>
          L(
            'Στις πάνω καρτέλες βρίσκεις Βελτίωση, Βιβλία, Παίξε, Κοινή ανάλυση, Ζωντανά, Προετοιμασία και Τουρνουά OTB. Την πρώτη φορά που ανοίγεις καθεμία, θα σου δείξω με δυο λόγια τι κάνει.',
            'In the top tabs you will find Improve, Books, Play, Shared analysis, Watch Live, Prepare and OTB Tournaments. The first time you open each one, a short note will explain it.',
          ),
      },
    ],
  },
  {
    id: 'improve',
    when: g('improve'),
    steps: [
      {
        at: [g('improve')],
        title: () => L('Βελτίωση', 'Improve'),
        text: () =>
          L(
            'Τακτικά για να ακονίσεις το μάτι σου, Ανοίγματα για εκπαίδευση ρεπερτορίου, Φινάλε για να τα μάθεις και να τα εξασκήσεις, Στρατηγικά για τα σχέδια των μεγάλων παικτών, και Συντεταγμένες για να ξέρεις κάθε τετράγωνο. Διάλεξε από εδώ.',
            'Tactics to sharpen your eye, Openings for repertoire training, Endgames to learn and practise them, Strategy for the plans of great players, and Coordinates to know every square. Pick one here.',
          ),
      },
    ],
  },
  {
    id: 'openings',
    when: g('page-openings'),
    steps: [
      {
        at: [g('nav-openings')],
        title: () => L('Ανοίγματα', 'Openings'),
        text: () =>
          L(
            'Εκπαίδευση ρεπερτορίου με τυχαίες γραμμές, συστηματικό πέρασμα υποβαριάντων και επανάληψη κατά διαστήματα πάνω στις δικές σου βάσεις ή μελέτες Lichess.',
            'Repertoire training with random lines, systematic subvariation branches, and spaced repetition on your own databases or Lichess studies.',
          ),
      },
    ],
  },
  {
    // fresh install: puzzle download appears before the levels
    id: 'puzzles',
    when: `${g('page-tactics')} ${g('puzzles')}`,
    steps: [
      {
        at: [`${g('page-tactics')} ${g('puzzles')}`],
        title: () => L('Τακτικά: πρώτα οι γρίφοι', 'Tactics: first, the puzzles'),
        text: () =>
          L(
            'Οι γρίφοι κατεβαίνουν μία φορά, την πρώτη. Το «Προτεινόμενο» είναι ήδη επιλεγμένο: πάτα «Λήψη και εισαγωγή» και, μόλις τελειώσει, διαλέγεις επίπεδο και ξεκινάς.',
            'Puzzles are downloaded once, the first time. “Recommended” is already selected: press “Download and import”, and when it is done, pick a level and start.',
          ),
      },
    ],
  },
  {
    id: 'tactics',
    when: `${g('page-tactics')} ${g('levels')}`,
    steps: [
      {
        at: [`${g('page-tactics')} ${g('levels')}`],
        title: () => L('Τακτικά', 'Tactics'),
        text: () =>
          L(
            'Γρίφοι για κάθε επίπεδο: διάλεξε από «Πολύ εύκολο» ως «Πολύ δύσκολο» και πάτα «Έναρξη». Αν δεν ξέρεις τι να διαλέξεις, το «Στάνταρ» δίνει απλά τακτικά στα μέτρα σου.',
            'Puzzles for every level: choose from “Easiest” to “Hardest” and press “Start”. Not sure? “Standard” gives plain tactics that match your rating.',
          ),
      },
    ],
  },
  {
    id: 'endgame',
    when: g('page-endgame'),
    steps: [
      {
        at: [g('endgame'), g('nav-endgame')],
        title: () => L('Φινάλε σε δύο στάδια', 'Endgames in two stages'),
        text: () =>
          L(
            '1. Μαθήματα: από τα βασικά ματ ως τις μελέτες, τα βλέπεις βήμα βήμα σαν σχολιασμένη παρτίδα.\n2. Εξάσκηση: παίζεις τη θέση εναντίον του υπολογιστή, για να κερδίσεις ή να κρατήσεις την ισοπαλία.',
            '1. Lessons: from the basic mates to studies, shown step by step like an annotated game.\n2. Practice: play the position against the computer to win it or hold the draw.',
          ),
      },
    ],
  },
  {
    id: 'strategy',
    when: g('page-strategy'),
    steps: [
      {
        at: [g('nav-strategy')],
        title: () => L('Στρατηγικά', 'Strategy'),
        text: () =>
          L(
            'Στη στρατηγική σπάνια υπάρχει μία, αντικειμενικά καλύτερη κίνηση, γι’ αυτό οι ασκήσεις δεν της ταιριάζουν. Τη μαθαίνεις λοιπόν από σχολιασμένες παρτίδες μεγάλων παικτών του παρελθόντος, με ερωτήσεις στα κρίσιμα σημεία.',
            'In strategy there is rarely one objectively best move, so exercises suit it poorly. Instead, you learn it from annotated games of great players of the past, with questions at the key moments.',
          ),
      },
    ],
  },
  {
    id: 'bots',
    when: g('bots'),
    steps: [
      {
        at: [g('bots')],
        title: () => L('Παίξε: Bots', 'Play: Bots'),
        text: () =>
          L(
            'Διάλεξε αντίπαλο στο επίπεδο που θέλεις, από αρχάριο ως πολύ δυνατό, και τον ρυθμό του παιχνιδιού. Ιδανικό για να δοκιμάσεις όσα μαθαίνεις. Με ανθρώπους παίζεις στην κατηγορία Φίλος, δίπλα στα Bots.',
            'Pick an opponent at the level you want, from beginner to very strong, and the time control. A good way to try out what you learn. To play people, open Friend, next to Bots.',
          ),
      },
    ],
  },
  {
    id: 'friend',
    when: g('friend'),
    steps: [
      {
        at: [g('friend')],
        title: () => L('Παίξε: Φίλος', 'Play: Friend'),
        text: () =>
          L(
            'Διάλεξε χρώμα και ρολόι και κάλεσε: Φίλο ή Ομάδα από τη λίστα των Φίλων (στην ομάδα παίζει όποιος δεχτεί πρώτος και οι άλλοι βλέπουν), ή Link που ανοίγει στον browser χωρίς Ruru και χωρίς λογαριασμό, με QR για το κινητό και κωδικό για τον προβολέα. Υποστηρίζει premove, takeback, chat και Owl Emotes, και στο τέλος κάνετε ρεβάνς ή Κοινή ανάλυση με ένα κλικ. Για bot, άνοιξε τα Bots, δίπλα στην κατηγορία Φίλος.',
            'Pick colour and clock, then invite: a Friend or a Team from your Friends list (in a team, whoever accepts first plays and the others watch), or a Link that opens in the browser with no Ruru and no account, with a QR code for phones and a code for the projector. Includes premove, takeback, chat and Owl Emotes, and afterwards you can rematch or jump into Shared analysis in one click. For a bot, open Bots, next to Friend.',
          ),
      },
    ],
  },
  {
    id: 'minigames',
    when: g('minigames'),
    steps: [
      {
        at: [g('minigames')],
        title: () => L('Παίξε: Minigames', 'Play: Minigames'),
        text: () =>
          L(
            'Μικρά παιχνίδια με puzzles. Στη Νυχτερινή πτήση λύνεις puzzles για να φτάσεις στο φεγγάρι, και δίπλα σου πετάει το ρεκόρ σου, όπως ακριβώς το έκανες. Στο σόλο αγωνίζεσαι και με κουκουβάγιες που πετάνε στον ρυθμό σου. Στο τέλος ξαναλύνεις όσα έχασες.',
            'Small games with puzzles. In Night Flight you solve puzzles to reach the moon, and your own record flies beside you, exactly as you set it. In Solo you also race against owls that keep pace with you. At the end you can solve again what you missed.',
          ),
      },
    ],
  },
  {
    id: 'share',
    when: g('share'),
    steps: [
      {
        at: [g('share')],
        title: () => L('Κοινή ανάλυση', 'Shared analysis'),
        text: () =>
          L(
            'Αναλύστε μαζί μια παρτίδα, ζωντανά, με ένα link. Ο άλλος μπαίνει από τον browser του χωρίς λογαριασμό και βλέπει σε πραγματικό χρόνο κινήσεις, βαριάντες, βέλη, σχόλια και τη μηχανή σου. Υποστηρίζει κρυπτογραφημένο ήχο, πολλές κάμερες, Χεράκι (Raise Hand), chat, Owl Emotes και συγχρονισμένο βίντεο (YouTube, Twitch, Kick).',
            'Analyse a game together, live, with a link. Your guest joins from their browser with no account and sees moves, variations, arrows, comments and your engine in real time. Includes encrypted voice, multiple cameras, Raise Hand, chat, Owl Emotes and synced video (YouTube, Twitch, Kick).',
          ),
      },
    ],
  },
  {
    id: 'watch',
    when: g('watch'),
    steps: [
      {
        at: [g('watch')],
        title: () => L('Ζωντανά τουρνουά', 'Watch Live'),
        text: () =>
          L(
            'Παρακολούθησε ζωντανές παρτίδες από μεγάλα τουρνουά σε όλο τον κόσμο, με πραγματικά ρολόγια. Άνοιξε οποιαδήποτε παρτίδα για δική σου ανάλυση με Stockfish, αποθήκευσέ τη στη βάση σου ή ξεκίνα με ένα κλικ Κοινή ανάλυση με φίλους.',
            'Follow live games from major tournaments worldwide with real clocks. Open any game for local Stockfish analysis, save it to your database, or launch a Shared analysis with friends in one click.',
          ),
      },
    ],
  },
  {
    id: 'prep',
    when: g('prep'),
    steps: [
      {
        at: [g('prep')],
        title: () => L('Προετοιμασία για αντίπαλο', 'Prepare for opponent'),
        text: () =>
          L(
            'Φτιάξε φάκελο αντιπάλου συνδυάζοντας τοπικές βάσεις (FIDE/OTB) με προφίλ Lichess και Chess.com. Δες σκορ με λευκά και μαύρα, Elo και δέντρο ανοιγμάτων με διαδραστική σκακιέρα για να βρεις τι παίζει και πού δυσκολεύεται.',
            'Build an opponent dossier combining local databases (FIDE/OTB) with Lichess and Chess.com profiles. See White and Black scores, Elo, and an opening tree with an interactive board to spot what they play and where they struggle.',
          ),
      },
    ],
  },
  {
    id: 'otb',
    when: g('otb'),
    steps: [
      {
        at: [g('otb')],
        title: () => L('Τουρνουά OTB', 'OTB Tournaments'),
        text: () =>
          L(
            'Βρες τουρνουά OTB με φίλτρα, παράβολα και προσφορές, ή φόρτωσε αρχείο .xlsx από το Chess-Results για scouting αντιπάλων και Προετοιμασία με ένα κλικ. Επιβεβαίωνε πάντα ημερομηνίες, παράβολα και όρους στην επίσημη προκήρυξη.',
            'Find OTB tournaments with filters, entry fees and offers, or load a Chess-Results .xlsx file for opponent scouting and one-click Prepare. Always verify dates, fees and conditions in the official tournament announcement.',
          ),
      },
    ],
  },
  {
    id: 'books',
    when: g('books'),
    steps: [
      {
        at: [g('books')],
        title: () => L('Βιβλία', 'Books'),
        text: () =>
          L(
            'Δύο τρόποι για τα σκακιστικά σου βιβλία. «Μελέτη με βιβλίο»: ένα PDF ή EPUB δίπλα στη σκακιέρα, και σκαναρισμένο. Πάτα ένα διάγραμμα και στήνεται η θέση. Με το «Απόκομμα» φέρνεις τις κινήσεις που θα κυκλώσεις και με την «Εισαγωγή σελίδων» ολόκληρες σελίδες, και παρτίδα που συνεχίζεται στις επόμενες. «Βιβλίο σε βάση»: όλο το βιβλίο γίνεται βάση, κάθε παρτίδα με τις βαριάντες και τα σχόλιά της. Καλύτερα με ψηφιακά PDF και EPUB χωρίς DRM, πειραματικά με σκαναρισμένα.',
            'Two ways to use your chess books. “Study a book”: a PDF or EPUB beside the board, scanned books too. Click a diagram and the position is set up. “Snip” brings the moves you frame, and “Import pages” whole pages, also a game that goes on over the next pages. “Book to database”: the whole book becomes a database, every game with its variations and comments. Best with digital PDFs and DRM-free EPUBs, experimental with scanned ones.',
          ),
      },
    ],
  },
  {
    id: 'board',
    when: g('board-tools'),
    steps: [
      {
        at: [g('board-tools')],
        title: () => L('Σκακιέρα & εργαλεία ανάλυσης', 'Board & analysis tools'),
        text: () =>
          L(
            'Από εδώ στήνεις θέση, κάνεις «Εκπαίδευση», ξεκινάς «Κοινή ανάλυση» ή ανοίγεις Βίντεο, PDF και Απόκομμα οθόνης. Κάτω έχεις Stockfish, Αναφορά και Πλήρη ανάλυση με Ruru Coach, ενώ από το μενού «Προβολή» βάζεις και τις κινήσεις κάτω από τη σκακιέρα.',
            'From here you can set up a position, use “Training”, start “Shared analysis”, or open Video, PDF and Screen Snip. Below you have Stockfish, Reference and Full analysis with Ruru Coach, and from the “View” menu you can also place moves below the board.',
          ),
      },
    ],
  },
];

/**
 * First selector element visible on screen. With `onTop` (for targets), also checks that it is not clipped
 * by an overflow parent or covered: at its center point is either itself (or our popover).
 */
function shown(sel: string, onTop = false): Element | null {
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight)) continue;
    if (onTop) {
      const x = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2));
      const y = Math.min(window.innerHeight - 1, Math.max(0, r.top + Math.min(r.height / 2, 12)));
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(el.contains(hit) || hit.closest('.guide-pop'))) continue;
    }
    return el;
  }
  return null;
}

const WIDTH = 320;
const GAP = 12;
/** what the tip leaves free at the edges of the window */
const EDGE = 8;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where a tip of this height goes: below its target, or above it. A target as tall as the window leaves no room: the
 * tip then lies on its lower part.
 */
export function tipSpot(at: Box, height: number, view: { width: number; height: number }): { side: 'below' | 'above' | 'over'; left: number; top: number; arrow: number } {
  const middle = (at.left + at.right) / 2;
  const left = Math.max(EDGE, Math.min(view.width - WIDTH - EDGE, middle - WIDTH / 2));
  const arrow = Math.max(18, Math.min(WIDTH - 18, middle - left));
  const above = at.top - GAP - height;
  if (at.bottom + GAP + height + EDGE <= view.height) return { side: 'below', left, top: at.bottom + GAP, arrow };
  if (above >= EDGE) return { side: 'above', left, top: above, arrow };
  return { side: 'over', left, top: Math.max(EDGE, view.height - height - 2 * EDGE), arrow };
}

interface Place {
  key: string;
  topic: Topic;
  step: number;
  /** target selector: the popover stays anchored to it while visible */
  sel: string;
  /** the target on the screen */
  at: Box;
}

/** Target bounding box on screen; for full-width block headings, only their text bounds. */
function rectOf(el: Element): DOMRect {
  if (getComputedStyle(el).display !== 'block') return el.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(el);
  const r = range.getBoundingClientRect();
  return r.width > 0 ? r : el.getBoundingClientRect();
}

function placeAt(topic: Topic, step: number, sel: string, el: Element): Place {
  const { left, top, right, bottom } = rectOf(el);
  return {
    key: `${topic.id}:${step}:${sel}:${[left, top, right, bottom, window.innerWidth, window.innerHeight].map(Math.round).join(':')}`,
    topic,
    step,
    sel,
    at: { left, top, right, bottom },
  };
}

export function Guide() {
  const state = (useApp((s) => (s.settings?.ui as Record<string, unknown> | undefined)?.guide) ?? {}) as GuideState;
  const seen = state.seen ?? [];
  const off = state.off === true;
  // current step for each multi-step topic (session-only)
  const steps = useRef(new Map<string, number>());
  const [place, setPlace] = useState<Place | null>(null);
  const [bump, setBump] = useState(0);
  const current = useRef<Place | null>(null);
  current.current = place;
  // the height of the tip decides where it goes: measured once it is drawn, before it shows
  const pop = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (pop.current) setHeight(pop.current.offsetHeight);
  });

  const finish = (topic: Topic) => {
    steps.current.delete(topic.id);
    current.current = null;
    setPlace(null);
    const ui = (useApp.getState().settings?.ui as Record<string, unknown> | undefined) ?? {};
    const now = (ui.guide ?? {}) as GuideState;
    setUiLater({ guide: { ...now, seen: [...new Set([...(now.seen ?? []), topic.id])] } });
  };
  const advance = (topic: Topic, step: number) => {
    if (step >= topic.steps.length - 1) return finish(topic);
    steps.current.set(topic.id, step + 1);
    current.current = null;
    setPlace(null);
    setBump((b) => b + 1);
  };

  useEffect(() => {
    if (off) {
      steps.current.clear();
      setPlace(null);
      return;
    }
    const tick = () => {
      // do not show over dialogs (the topic resumes once they close)
      if (shown('.modal-backdrop, .win-backdrop')) {
        current.current = null;
        return setPlace(null);
      }
      // keep the visible popover anchored to its target; if it disappeared on the last step, the user moved on
      const was = current.current;
      if (was && !seen.includes(was.topic.id)) {
        const el = shown(was.topic.when) && shown(was.sel, true);
        if (el) return setPlace((p) => (p?.key === placeAt(was.topic, was.step, was.sel, el).key ? p : placeAt(was.topic, was.step, was.sel, el)));
        if (was.step === was.topic.steps.length - 1) return finish(was.topic);
      }
      for (const topic of TOPICS) {
        if (seen.includes(topic.id) || !shown(topic.when)) continue;
        const k = steps.current.get(topic.id) ?? 0;
        for (const sel of topic.steps[k].at) {
          const el = shown(sel, true);
          if (el) return setPlace(placeAt(topic, k, sel, el));
        }
      }
      setPlace(null);
    };
    tick();
    const timer = setInterval(tick, 400);
    window.addEventListener('resize', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('resize', tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [off, seen.join('|'), bump]);

  // clicking the target itself (e.g. "New database"): step completed
  const placeKey = place ? `${place.topic.id}:${place.step}:${place.sel}` : '';
  useEffect(() => {
    const p = current.current;
    const el = p && shown(p.sel, true);
    if (!p || !el) return;
    const fn = () => advance(p.topic, p.step);
    el.addEventListener('click', fn, true);
    return () => el.removeEventListener('click', fn, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeKey]);

  if (!place) return null;
  const { topic, step, at } = place;
  const spot = tipSpot(at, height, { width: window.innerWidth, height: window.innerHeight });
  const s = topic.steps[step];
  const last = step === topic.steps.length - 1;
  return (
    <>
      <div className="guide-ring" style={{ left: at.left - 4, top: at.top - 4, width: at.right - at.left + 8, height: Math.min(at.bottom, window.innerHeight - EDGE) - at.top + 8 }} aria-hidden />
      <div
        ref={pop}
        className={`guide-pop ${spot.side}`}
        style={{ left: spot.left, top: spot.top, width: WIDTH, ['--arrow' as string]: `${spot.arrow}px` }}
        role="dialog"
        aria-label={s.title()}
      >
        <button className="guide-x" onClick={() => finish(topic)} aria-label={L('Κλείσιμο', 'Close')} title={L('Κλείσιμο', 'Close')}>
          <X size={14} />
        </button>
        <b className="guide-title">{s.title()}</b>
        <p className="guide-text">{s.text()}</p>
        <div className="guide-foot">
          <button
            className="guide-off"
            title={L('Κλείνει όλο τον οδηγό. Το «?» πάνω δεξιά τον ξανανοίγει όποτε θέλεις', 'Skips the entire tutorial. Click “?” at the top right to restart anytime')}
            onClick={() => setUiLater({ guide: { ...state, off: true } })}
          >
            {L('Παράλειψη οδηγού', 'Skip tutorial')}
          </button>
          {topic.steps.length > 1 && (
            <span className="faint tnum">
              {step + 1} / {topic.steps.length}
            </span>
          )}
          <button className="primary" onClick={() => advance(topic, step)}>
            {last ? L('Κατάλαβα', 'Got it') : L('Επόμενο', 'Next')}
          </button>
        </div>
      </div>
    </>
  );
}

/** Top bar "?": restart tips from the beginning. */
export function restartGuide(): void {
  setUiLater({ guide: { seen: [], off: false } });
}
