/**
 * Σημειώσεις εκδόσεων (Release Notes / Patch Notes) σε Ελληνικά και Αγγλικά, γραμμένες καθαρά για
 * τους σκακιστές-χρήστες της εφαρμογής. Νεότερη έκδοση πάντα πρώτη.
 */

export type Localized = { el: string; en: string };
export type NoteKind = 'new' | 'improved' | 'fix';
export type NoteCategory = 'share' | 'social' | 'db' | 'prep' | 'training' | 'app';

export interface ReleaseHighlight {
  icon: NoteCategory;
  title: Localized;
  desc: Localized;
}

export interface ReleaseItem {
  kind: NoteKind;
  title: Localized;
  desc: Localized;
  /** ήρθε από σχόλια χρηστών (Reddit, Feedback κ.λπ.): σήμα «Από τα σχόλιά σας» */
  fromUsers?: boolean;
}

export interface ReleaseSection {
  category: NoteCategory;
  title: Localized;
  items: ReleaseItem[];
}

export interface ReleaseNote {
  version: string;
  date: Localized;
  headline: Localized;
  subtitle: Localized;
  /** σημείωμα του δημιουργού στην αρχή της έκδοσης (παράγραφοι) */
  devNote?: Localized[];
  highlights: ReleaseHighlight[];
  sections: ReleaseSection[];
}

export const RELEASE_NOTES: readonly ReleaseNote[] = [
  {
    version: '3.3.0',
    date: { el: 'Νοέμβριος 2026', en: 'November 2026' },
    headline: { el: 'Ruru Chess 3.3 — Η νέα καρτέλα «Βιβλία»', en: 'Ruru Chess 3.3 — The new Books tab' },
    subtitle: {
      el: 'Μελέτησε τα σκακιστικά σου βιβλία σε PDF δίπλα στη σκακιέρα, κάνε βάση βιβλία PDF και EPUB, ένωσε πολλές παρτίδες σε μία και ξεχώρισε με μια ματιά τις καλές και τις κακές κινήσεις από το χρώμα τους.',
      en: 'Study your chess books in PDF right next to the board, turn PDF and EPUB books into databases, merge many games into one, and tell good moves from bad ones at a glance by their colour.',
    },
    devNote: [
      {
        el: 'Πριν δεις τι νέο φέρνει η 3.3.0, μια ειλικρινής σκέψη: αφιέρωσα πολύ χρόνο και κόπο στην εισαγωγή βιβλίων, και όταν είδα πόσο πολύ την ξεχωρίσατε ενώ στην πράξη δεν ήταν ακόμα αρκετά καλή, με στεναχώρησε λίγο — ειδικά όσο υπάρχουν και οι υπόλοιπες λειτουργίες της εφαρμογής (βάσεις, προετοιμασία αντιπάλων, κοινή μελέτη με φίλους, εκπαίδευση, ανάλυση). Για να το ανταποδώσω, η ανάγνωση βιβλίων βελτιώθηκε πάρα πολύ (και με προσθήκη EPUB) και πρόσθεσα τη νέα «Μελέτη με PDF» δίπλα στη σκακιέρα, μαζί με διορθώσεις για αρκετά bugs που μου στείλατε. Χωρίς το feedback σας δεν θα είχε γίνει τίποτα από όλα αυτά — ένα μεγάλο ευχαριστώ σε όλους!',
        en: 'Before checking out what’s new in 3.3.0, an honest note: I put a lot of time and effort into the book importer, and seeing how many of you singled it out while it still wasn’t good enough really was a bit sad — especially alongside everything else in the app (databases, opponent prep, live shared study, training, analysis). To make up for it, book import has been dramatically improved (now with EPUB support too), and I built the brand-new side-by-side PDF Study mode, alongside fixes for several bugs you reported. None of this would have happened without your feedback — thank you all so much!',
      },
      {
        el: 'Αν θέλεις να στηρίξεις το Ruru, το καλύτερο που μπορείς να κάνεις για τώρα είναι να του βάλεις ένα αστεράκι στο GitHub. Και αν θέλεις να δεις πώς γίνονται τα πράγματα, ανεβάζω μικρά βίντεο-οδηγούς στο κανάλι μας στο YouTube.',
        en: 'If you want to support Ruru, the best thing you can do for now is to give it a star on GitHub. And if you want to see how things work, I post short tutorial videos on our YouTube channel.',
      },
    ],
    highlights: [
      {
        icon: 'db',
        title: { el: 'Μελέτη με PDF', en: 'Study a PDF' },
        desc: {
          el: 'Το βιβλίο ανοίγει σε πάνελ δίπλα στη σκακιέρα. Ένα κλικ σε διάγραμμα στήνει τη θέση του, και οι κινήσεις των σελίδων έρχονται κατευθείαν στη σκακιέρα. Όλα γίνονται στον υπολογιστή σου, χωρίς internet.',
          en: 'The book opens in a panel next to the board. One click on a diagram sets up its position, and the moves on the pages come straight to the board. Everything happens on your PC, with no internet.',
        },
      },
      {
        icon: 'db',
        title: { el: 'Βιβλία EPUB', en: 'EPUB books' },
        desc: {
          el: 'Το «Βιβλίο σε βάση» διαβάζει πια και βιβλία EPUB (χωρίς DRM): όλο το βιβλίο γίνεται βάση, κάθε παρτίδα με τις βαριάντες και τα σχόλιά της.',
          en: '“Book to database” now also reads EPUB books (without DRM): the whole book becomes a database, every game with its variations and comments.',
        },
      },
      {
        icon: 'db',
        title: { el: 'Συγχώνευση παρτίδων', en: 'Merge games' },
        desc: {
          el: 'Ένωσε πολλές παρτίδες σε μία, με όλες τις βαριάντες τους. Ιδανικό για κεφάλαια βιβλίων που χωρίστηκαν σε πολλές παρτίδες.',
          en: 'Combine many games into one, with all their variations. Ideal for book chapters that were split into many games.',
        },
      },
    ],
    sections: [
      {
        category: 'db',
        title: { el: 'Βιβλία', en: 'Books' },
        items: [
          {
            kind: 'new',
            title: { el: 'Νέα καρτέλα «Βιβλία»', en: 'New “Books” tab' },
            desc: {
              el: 'Τα σκακιστικά σου βιβλία έχουν πια δική τους καρτέλα στο κύριο παράθυρο, με δύο εργαλεία: «Μελέτη με PDF» και «Βιβλίο σε βάση (PDF / EPUB)».',
              en: 'Your chess books now have their own tab in the main window, with two tools: “Study a PDF” and “Book to database (PDF / EPUB)”.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Μελέτη με PDF', en: 'Study a PDF' },
            desc: {
              el: 'Το PDF ανοίγει σε πάνελ αριστερά από τη σκακιέρα, ψηφιακό ή σκαναρισμένο, και δουλεύει 100% offline. Με ένα κλικ βρίσκονται τα διαγράμματα της σελίδας, και ένα κλικ σε καθένα στήνει τη θέση του στη σκακιέρα. Αν κάποιο δεν βρεθεί, το κόβεις μόνος σου με το «Κόψε».',
              en: 'The PDF opens in a panel to the left of the board, digital or scanned, and works 100% offline. One click finds the diagrams on the page, and one click on any of them sets up its position on the board. If one is missed, cut it out yourself with “Crop”.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Εισαγωγή σελίδων', en: 'Import pages' },
            desc: {
              el: 'Οι κινήσεις μίας ή περισσότερων σελίδων (έως 20) έρχονται κατευθείαν στη σκακιέρα, ως παρτίδα με τις βαριάντες και τα σχόλιά της.',
              en: 'The moves of one or more pages (up to 20) come straight to the board, as a game with its variations and comments.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Απόκομμα', en: 'Snip' },
            desc: {
              el: 'Σύρε ορθογώνια γύρω από το κείμενο που θέλεις, ακόμη και σε διαδοχικές σελίδες, και φέρ’ το στη σκακιέρα. Το ψηφιακό κείμενο διαβάζεται όπως είναι, και όπου χρειάζεται η σελίδα διαβάζεται με OCR σε υψηλή ανάλυση (300 DPI). Με το «Από τη θέση της σκακιέρας» οι κινήσεις συνεχίζουν από τη θέση που έχεις ήδη στη σκακιέρα, π.χ. από ένα διάγραμμα.',
              en: 'Drag rectangles around the text you want, even across consecutive pages, and bring it to the board. Digital text is read as it is, and where needed the page is read with high-resolution OCR (300 DPI). With “From current board position”, the moves continue from the position already on the board, e.g. from a diagram.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Μόνο κινήσεις (χωρίς σχόλια)', en: 'Moves only (no comments)' },
            desc: {
              el: 'Στην «Εισαγωγή σελίδων» και στο «Απόκομμα» μπορείς να φέρεις μόνο τις κινήσεις, χωρίς τα σχόλια του βιβλίου.',
              en: 'In “Import pages” and “Snip” you can bring just the moves, without the book’s comments.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Σελιδοδείκτες με όνομα', en: 'Named bookmarks' },
            desc: {
              el: 'Βάλε όσους σελιδοδείκτες θέλεις («Ασκήσεις», «Λύσεις», «Κεφ. 3»…). Όταν πηγαίνεις σε έναν, το «← σ. X» σε γυρίζει στη σελίδα από όπου ήρθες.',
              en: 'Add as many bookmarks as you like (“Exercises”, “Solutions”, “Ch. 3”…). When you jump to one, “← p. X” takes you back to the page you came from.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Βάση μελέτης', en: 'Study database' },
            desc: {
              el: 'Κάθε PDF έχει τη δική του βάση. Το «Αποθήκευση & Νέα» γράφει εκεί την παρτίδα ή τη θέση της σκακιέρας και σου δίνει καθαρή σκακιέρα για την επόμενη, το «Αποθήκευση όλων» κρατά με μιας όλα τα διαγράμματα της σελίδας, και με τα ◀ ▶ ξαναβλέπεις όσα έχεις αποθηκεύσει.',
              en: 'Every PDF has its own database. “Save & New” writes the game or position on the board there and gives you a clean board for the next one, “Save all” keeps every diagram on the page in one go, and ◀ ▶ step through everything you have saved.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Βιβλία EPUB', en: 'EPUB books' },
            desc: {
              el: 'Το «Βιβλίο σε βάση» διαβάζει και αρχεία EPUB χωρίς DRM, εκτός από PDF.',
              en: '“Book to database” reads EPUB files without DRM, as well as PDFs.',
            },
          },
          {
            kind: 'improved',
            title: { el: 'Καλύτερη ανάγνωση σκαναρισμένων PDF', en: 'Better reading of scanned PDFs' },
            desc: {
              el: 'Τα σκαναρισμένα βιβλία διαβάζονται πιο σωστά, και τα διαγράμματα φινάλε δεν γυρίζουν πια κατά λάθος ανάποδα.',
              en: 'Scanned books are read more accurately, and endgame diagrams are no longer turned upside down by mistake.',
            },
          },
        ],
      },
      {
        category: 'db',
        title: { el: 'Βάσεις & Ανάλυση', en: 'Databases & Analysis' },
        items: [
          {
            kind: 'new',
            title: { el: 'Συγχώνευση παρτίδων', en: 'Merge games' },
            desc: {
              el: 'Διάλεξε παρτίδες στη λίστα και πάτα «Συγχώνευση παρτίδων…». Γίνονται μία νέα παρτίδα στην ίδια βάση: η πρώτη δίνει την κύρια γραμμή και οι άλλες μπαίνουν ως βαριάντες και υπο-βαριάντες. Οι αρχικές παρτίδες μένουν όπως ήταν.',
              en: 'Select games in the list and choose “Merge games…”. They become one new game in the same database: the first gives the main line and the others go in as variations and sub-variations. The original games stay as they were.',
            },
          },
          {
            kind: 'improved',
            fromUsers: true,
            title: { el: 'Καρτέλα «Ανοίγματα» της βάσης', en: 'The database “Openings” tab' },
            desc: {
              el: 'Κουμπί αναστροφής σκακιέρας, διπλό κλικ σε παρτίδα για να ανοίξει, και προαιρετική μηχανή. Η γραμμή και η αναστροφή μένουν όπως τις άφησες όταν πας στις «Παρτίδες» και γυρίσεις.',
              en: 'A flip-board button, double-click on a game to open it, and an optional engine. Your line and the board’s orientation stay as you left them when you go to “Games” and come back.',
            },
          },
          {
            kind: 'fix',
            title: { el: 'Δεξί κλικ στη λίστα παρτίδων', en: 'Right-click in the game list' },
            desc: {
              el: 'Διαγραφή, Επαναφορά, Αντιγραφή, Εξαγωγή και Αποστολή από το δεξί κλικ γίνονται πια αμέσως, με ένα κλικ, και πάντα στη σωστή παρτίδα.',
              en: 'Delete, Restore, Copy, Export and Send from the right-click menu now act straight away, with one click, and always on the right game.',
            },
          },
        ],
      },
      {
        category: 'app',
        title: { el: 'Σκακιέρα & Σημειογραφία', en: 'Board & Notation' },
        items: [
          {
            kind: 'new',
            title: { el: 'Χρώματα στις αξιολογήσεις κινήσεων', en: 'Colours for move annotations' },
            desc: {
              el: 'Στη σημειογραφία τα σύμβολα έχουν χρώμα: !! χρυσό, ! πράσινο, !? μπλε, ?! κεχριμπαρί, ? πορτοκαλί, ?? κόκκινο. Στη σκακιέρα ένα μικρό σήμα δείχνει την αξιολόγηση της κίνησης (κρύβεται στην «Εκπαίδευση», για να μη μαρτυρά τη λύση).',
              en: 'In the notation the symbols are coloured: !! gold, ! green, !? blue, ?! amber, ? orange, ?? red. On the board a small badge shows the move’s annotation (hidden in “Training”, so it doesn’t give the answer away).',
            },
          },
          {
            kind: 'new',
            fromUsers: true,
            title: { el: 'Αναστροφή στο «Στήσε θέση»', en: 'Flip in “Set up position”' },
            desc: {
              el: 'Το «Στήσε θέση» έχει πια κουμπί για να γυρίσεις τη σκακιέρα και να στήσεις τη θέση από την πλευρά των μαύρων.',
              en: '“Set up position” now has a button to flip the board and set up the position from Black’s side.',
            },
          },
        ],
      },
    ],
  },
  {
    version: '3.2.1',
    date: { el: 'Νοέμβριος 2026', en: 'November 2026' },
    headline: { el: 'Ruru Chess 3.2.1 — Ενημερώσεις με ένα κλικ', en: 'Ruru Chess 3.2.1 — One-click updates' },
    subtitle: {
      el: 'Οι νέες εκδόσεις κατεβαίνουν πλέον μόνες τους και μπαίνουν με ένα κλικ, χωρίς να ψάχνεις αρχεία στο GitHub. Αν έρχεσαι από την 3.1, θα βρεις παρακάτω και όσα έφερε η 3.2: σκαναρισμένα βιβλία, νέοι ήχοι και Feedback.',
      en: 'New versions now download by themselves and install with one click, with no hunting for files on GitHub. If you are coming from 3.1, you will find below everything 3.2 brought: scanned books, new sounds and Feedback.',
    },
    highlights: [
      {
        icon: 'app',
        title: { el: 'Ενημέρωση με ένα κλικ', en: 'One-click update' },
        desc: {
          el: 'Όταν βγαίνει νέα έκδοση, κατεβαίνει μόνη της στο παρασκήνιο. Πατάς «Εγκατάσταση τώρα» όποτε θέλεις: το Ruru κλείνει και ανοίγει ξανά ενημερωμένο.',
          en: 'When a new version comes out, it downloads by itself in the background. Press “Install now” whenever you like: Ruru closes and reopens updated.',
        },
      },
      {
        icon: 'app',
        title: { el: 'Εσύ αποφασίζεις', en: 'You decide' },
        desc: {
          el: 'Η εγκατάσταση γίνεται μόνο με το κλικ σου, ποτέ στη μέση μιας παρτίδας. Αν δεν θέλεις αυτόματη λήψη (περίπου 130 MB), κλείσ’ την στις Ρυθμίσεις.',
          en: 'Installing only happens with your click, never in the middle of a game. If you don’t want automatic downloads (about 130 MB), turn them off in Settings.',
        },
      },
    ],
    sections: [
      {
        category: 'app',
        title: { el: 'Εφαρμογή', en: 'App' },
        items: [
          {
            kind: 'new',
            title: { el: 'Ενημέρωση με ένα κλικ', en: 'One-click update' },
            desc: {
              el: 'Η νέα έκδοση κατεβαίνει από τη σελίδα εκδόσεων του Ruru στο GitHub και ελέγχεται ότι είναι το σωστό αρχείο πριν μπει. Χωρίς αυτόματη λήψη, το κουμπί «Ενημέρωση» κατεβάζει και εγκαθιστά με ένα κλικ.',
              en: 'The new version is downloaded from Ruru’s releases page on GitHub and checked to be the right file before it is installed. Without automatic downloads, the “Update” button downloads and installs with one click.',
            },
          },
          {
            kind: 'improved',
            title: { el: 'Φορητή έκδοση: λήψη κατευθείαν', en: 'Portable version: direct download' },
            desc: {
              el: 'Στη φορητή έκδοση το κουμπί της νέας έκδοσης κατεβάζει κατευθείαν το νέο zip, χωρίς τη σελίδα του GitHub.',
              en: 'In the portable version, the new-version button downloads the new zip directly, without the GitHub page.',
            },
          },
          {
            kind: 'fix',
            title: { el: 'Η ρύθμιση «Έλεγχος για νέα έκδοση» κρατιέται', en: 'The “Check for a new version” setting is kept' },
            desc: {
              el: 'Αν την έκλεινες στις Ρυθμίσεις, ξανάνοιγε μόνη της. Τώρα αποθηκεύεται.',
              en: 'If you turned it off in Settings, it switched itself back on. Now it is saved.',
            },
          },
        ],
      },
    ],
  },
  {
    version: '3.2.0',
    date: { el: 'Νοέμβριος 2026', en: 'November 2026' },
    headline: { el: 'Ruru Chess 3.2 — Σκαναρισμένα βιβλία, νέοι ήχοι & Feedback', en: 'Ruru Chess 3.2 — Scanned Books, New Sounds & Feedback' },
    subtitle: {
      el: 'Βελτιωμένη ανάγνωση σκαναρισμένων βιβλίων, νέο σετ ήχων με ήχο ματ και δικοί σου ήχοι, κουμπί Feedback, η καλύτερη κίνηση δίπλα στο σκορ και πολλές διορθώσεις από τα σχόλιά σας.',
      en: 'Improved reading of scanned books, a new sound set with a mate sound and your own sounds, a Feedback button, the best move next to the engine score, and many fixes from your comments.',
    },
    devNote: [
      {
        el: 'Σας ευχαριστώ πολύ για την ανταπόκριση. Τα σχόλιά σας βοήθησαν πραγματικά: πολλές αλλαγές αυτής της έκδοσης ήρθαν από εσάς και έχουν το σήμα «Από τα σχόλιά σας». Γι’ αυτό γράφω τώρα αυτό το σημείωμα. Συνεχίστε να μου γράφετε, πλέον και από το κουμπί Feedback.',
        en: 'Thank you so much for the response. Your feedback really helped: many changes in this version came from you and carry the “From your feedback” badge. That is why I am writing this note now. Keep writing to me, now also through the Feedback button.',
      },
      {
        el: 'Ήθελα να βγάλω μια μεγαλύτερη ενημέρωση, αλλά κάποια bugs και οι λανθασμένες προειδοποιήσεις από antivirus έπρεπε να διορθωθούν τώρα. Πολλοί από εσάς χρησιμοποιείτε το Ruru για να βλέπετε το Παγκόσμιο Πρωτάθλημα, και ήθελα όλα να δουλεύουν τέλεια.',
        en: 'I wanted to ship a bigger update, but some bugs and the false antivirus warnings had to be fixed now. Many of you use Ruru to follow the World Championship, and I wanted everything to work perfectly.',
      },
      {
        el: 'Για τη βελτιωμένη ανάγνωση σκαναρισμένων βιβλίων δίσταζα, γιατί είναι βαριά για πιο αδύναμους υπολογιστές, και ήθελα να τη βγάλω μαζί με μια ελαφρύτερη εκδοχή. Προς το παρόν είναι προαιρετική λήψη, με τις απαιτήσεις γραμμένες δίπλα στο κουμπί. Αν ο υπολογιστής σου δυσκολεύεται, το OCR των Windows δουλεύει όπως πριν.',
        en: 'I hesitated about the improved reading of scanned books, because it is heavy for weaker computers, and I wanted to release it together with a lighter version. For now it is an optional download, with its requirements written next to the button. If your PC struggles, Windows OCR works just as before.',
      },
      {
        el: 'Τον νέο ήχο τον έφτιαξα μόνος μου, ηχογραφώντας μια σκακιέρα, γιατί είναι δύσκολο να βρεις καλό ήχο με άδεια που να επιτρέπει να τον χρησιμοποιήσουμε. Αν δεν σου αρέσει, άλλαξέ τον από το κουμπί του ήχου: ο παλιός υπάρχει ως «Προηγούμενος ήχος».',
        en: 'I made the new sound myself by recording a chessboard, because it is hard to find a good sound with a license that lets us use it. If you don’t like it, change it from the sound button: the old one is still there as “Previous sound”.',
      },
      {
        el: 'Αν θέλεις να στηρίξεις το Ruru, το καλύτερο που μπορείς να κάνεις για τώρα είναι να του βάλεις ένα αστεράκι στο GitHub. Και αν θέλεις να δεις πώς γίνονται τα πράγματα, ανεβάζω μικρά βίντεο-οδηγούς στο κανάλι μας στο YouTube.',
        en: 'If you want to support Ruru, the best thing you can do for now is to give it a star on GitHub. And if you want to see how things work, I post short tutorial videos on our YouTube channel.',
      },
    ],
    highlights: [
      {
        icon: 'db',
        title: { el: 'Βελτιωμένη ανάγνωση σκαναρισμένων', en: 'Improved reading of scanned books' },
        desc: {
          el: 'Στο «Βιβλίο σε βάση» μπορείς να κατεβάσεις δωρεάν έναν καλύτερο αναγνώστη για σκαναρισμένα PDF. Τρέχει τοπικά στον υπολογιστή σου.',
          en: 'In “Book to database” you can download a better reader for scanned PDFs for free. It runs locally on your PC.',
        },
      },
      {
        icon: 'app',
        title: { el: 'Νέοι ήχοι & δικοί σου ήχοι', en: 'New sounds & your own sounds' },
        desc: {
          el: 'Νέο σετ ήχων «Ruru» με ξεχωριστό ήχο για το ματ, και «Δικοί μου ήχοι» για να βάλεις τα δικά σου αρχεία ήχου.',
          en: 'A new “Ruru” sound set with its own mate sound, plus “My sounds” to use your own audio files.',
        },
      },
      {
        icon: 'app',
        title: { el: 'Κουμπί Feedback', en: 'Feedback button' },
        desc: {
          el: 'Στείλε μας πρόβλημα, ιδέα ή ό,τι άλλο θέλεις κατευθείαν από την εφαρμογή, με το κουμπί πάνω δεξιά.',
          en: 'Send us a problem, an idea or anything else straight from the app, with the button at the top right.',
        },
      },
    ],
    sections: [
      {
        category: 'training',
        title: { el: 'Βελτίωση & Τακτικά', en: 'Improve & Tactics' },
        items: [
          {
            kind: 'fix',
            fromUsers: true,
            title: { el: 'Η σκακιέρα γυρίζει σε κάθε γρίφο', en: 'The board turns for every puzzle' },
            desc: {
              el: 'Στους γύρους με σερί, χρόνο και 3 λάθη η σκακιέρα γυρίζει πια προς την πλευρά που παίζει σε κάθε γρίφο, και υπάρχει κουμπί για να τη γυρίσεις μόνος σου.',
              en: 'In streak, timed and 3-mistake runs the board now turns to the side to move in every puzzle, and a Flip button lets you turn it yourself.',
            },
          },
          {
            kind: 'improved',
            fromUsers: true,
            title: { el: 'Ο γύρος σου δεν χάνεται', en: 'Your run is kept' },
            desc: {
              el: 'Αν πας σε άλλο τρόπο εξάσκησης και γυρίσεις, ο γύρος συνεχίζει από εκεί που τον άφησες.',
              en: 'If you switch to another training mode and come back, your run continues where you left it.',
            },
          },
        ],
      },
      {
        category: 'db',
        title: { el: 'Βάσεις, Ανάλυση & Βιβλία', en: 'Databases, Analysis & Books' },
        items: [
          {
            kind: 'new',
            fromUsers: true,
            title: { el: 'Η καλύτερη κίνηση δίπλα στο σκορ', en: 'Best move next to the score' },
            desc: {
              el: 'Η μηχανή δείχνει την καλύτερη κίνηση δίπλα στην αξιολόγηση, και οι γραμμές της δεν «χοροπηδούν» πια σε κάθε νέα κίνηση.',
              en: 'The engine shows its best move next to the evaluation, and its lines no longer jump around with every new move.',
            },
          },
          {
            kind: 'new',
            fromUsers: true,
            title: { el: 'Σύμπτυξη βαριαντών', en: 'Collapse variations' },
            desc: {
              el: 'Στη σημειογραφία μπορείς να κλείσεις μια βαριάντα για να βλέπεις καθαρά την κύρια γραμμή.',
              en: 'In the notation you can collapse a variation to keep the main line clear.',
            },
          },
          {
            kind: 'improved',
            fromUsers: true,
            title: { el: '←/→ στη λίστα παρτίδων', en: '←/→ in the game list' },
            desc: {
              el: 'Με τα βελάκια ←/→ περνάς τις κινήσεις της παρτίδας στην προεπισκόπηση χωρίς να την ανοίξεις.',
              en: 'The ←/→ arrow keys step through the moves of the game in the preview without opening it.',
            },
          },
          {
            kind: 'improved',
            title: { el: 'Βιβλίο ανοιγμάτων μέσα στο δέντρο', en: 'Opening book inside the tree' },
            desc: {
              el: 'Το βιβλίο Polyglot (.bin) το διαλέγεις, το αλλάζεις ή το αφαιρείς πια κατευθείαν από την καρτέλα «Βιβλίο» του δέντρου ανοιγμάτων, με μια σύντομη εξήγηση. Έφυγε από τις Ρυθμίσεις.',
              en: 'You now choose, change or remove the Polyglot book (.bin) right from the “Book” tab of the opening tree, with a short explanation. It is no longer in Settings.',
            },
          },
          {
            kind: 'improved',
            title: { el: 'Οριστική διαγραφή παρτίδων', en: 'Permanent game deletion' },
            desc: {
              el: 'Η διαγραφή παρτίδων (Del, κάδος ή «Διαγραφή…») τις σβήνει πια οριστικά, αφού πρώτα σε ρωτήσει. Η «Εύρεση διπλών» εξακολουθεί να τις σημαδεύει, με δυνατότητα επαναφοράς.',
              en: 'Deleting games (Del, the bin or “Delete…”) now removes them permanently, after asking you first. “Find duplicates” still only marks them, so you can restore them.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Βελτιωμένη ανάγνωση σκαναρισμένων βιβλίων', en: 'Improved reading of scanned books' },
            desc: {
              el: 'Προαιρετική λήψη μέσα από το «Βιβλίο σε βάση». Διαβάζει τα σκαναρισμένα PDF καλύτερα από το OCR των Windows. Θέλει περίπου 1 GB μνήμης και είναι πιο αργή (λίγα δευτερόλεπτα ανά σελίδα). Τα σκαναρισμένα βιβλία παραμένουν λιγότερο αξιόπιστα από τα ψηφιακά PDF.',
              en: 'An optional download inside “Book to database”. It reads scanned PDFs better than Windows OCR. It needs about 1 GB of memory and is slower (a few seconds per page). Scanned books remain less reliable than digital PDFs.',
            },
          },
        ],
      },
      {
        category: 'prep',
        title: { el: 'Προετοιμασία', en: 'Preparation' },
        items: [
          {
            kind: 'improved',
            title: { el: 'Καθαρότερη λίστα προετοιμασιών', en: 'A tidier preparation list' },
            desc: {
              el: 'Κάθε προετοιμασία έχει X για να τη βγάλεις από τη λίστα, και μια νέα προετοιμασία για τον ίδιο αντίπαλο με τα ίδια φίλτρα ενημερώνει την παλιά αντί να φτιάχνει δεύτερη.',
              en: 'Every preparation has an X to remove it from the list, and preparing again for the same opponent with the same filters updates the old one instead of creating a second.',
            },
          },
        ],
      },
      {
        category: 'app',
        title: { el: 'Σκακιέρα, Ήχοι & Εφαρμογή', en: 'Board, Sounds & App' },
        items: [
          {
            kind: 'new',
            fromUsers: true,
            title: { el: '«Δικοί μου ήχοι»', en: '“My sounds”' },
            desc: {
              el: 'Ανέβασε δικά σου αρχεία ήχου για κίνηση, φάγωμα, σαχ και ματ.',
              en: 'Upload your own audio files for move, capture, check and mate.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Σετ ήχων «Ruru»', en: '“Ruru” sound set' },
            desc: {
              el: 'Νέο προεπιλεγμένο σετ ήχων, με ξεχωριστό ήχο για το ματ.',
              en: 'A new default sound set, with its own mate sound.',
            },
          },
          {
            kind: 'new',
            fromUsers: true,
            title: { el: 'Επιλογές σκακιέρας', en: 'Board options' },
            desc: {
              el: 'Στις Ρυθμίσεις μπορείς να κλείσεις το χρώμα στην τελευταία κίνηση και τις κουκκίδες στις νόμιμες κινήσεις.',
              en: 'In Settings you can turn off the last-move highlight and the legal-move dots.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Κουμπί Feedback', en: 'Feedback button' },
            desc: {
              el: 'Στείλε πρόβλημα, ιδέα ή σχόλιο από το κουμπί πάνω δεξιά. Το email είναι προαιρετικό. Λεπτομέρειες στην Πολιτική Απορρήτου.',
              en: 'Send a problem, an idea or a comment from the button at the top right. Email is optional. Details are in the Privacy Policy.',
            },
          },
          {
            kind: 'fix',
            fromUsers: true,
            title: { el: 'Ruru.exe χωρίς ξεχωριστό πρόγραμμα εκκίνησης', en: 'Ruru.exe without a separate launcher' },
            desc: {
              el: 'Το Ruru.exe είναι πια η ίδια η εφαρμογή, χωρίς το μικρό πρόγραμμα εκκίνησης που κάποια antivirus έβλεπαν λανθασμένα ως ύποπτο. Στη Διαχείριση Εργασιών φαίνεται ως «Ruru Chess».',
              en: 'Ruru.exe is now the app itself, without the small launcher that some antivirus programs wrongly flagged as suspicious. Task Manager shows it as “Ruru Chess”.',
            },
          },
          {
            kind: 'fix',
            title: { el: 'Πολλά παράθυρα ανοιχτά', en: 'Many windows open' },
            desc: {
              el: 'Με 6 ή περισσότερα παράθυρα ανοιχτά (βάσεις, παρτίδες, Ρυθμίσεις), ένα νέο παράθυρο μπορούσε να μείνει για πάντα στο «Ruru…». Τώρα ανοίγει κανονικά, όσα παράθυρα κι αν έχεις.',
              en: 'With 6 or more windows open (databases, games, Settings), a new window could get stuck on “Ruru…” forever. Now it opens normally, however many windows you have.',
            },
          },
        ],
      },
    ],
  },
  {
    version: '3.1.0',
    date: { el: 'Νοέμβριος 2026', en: 'November 2026' },
    headline: { el: 'Ruru Chess 3.1 — Καλύτερη Κοινή Ανάλυση, Βίντεο & Εκδόσεις', en: 'Ruru Chess 3.1 — Better Shared Analysis, Video & Patch Notes' },
    subtitle: {
      el: 'Συγχρονισμένο YouTube βίντεο στην Κοινή Ανάλυση, έξυπνη αποχώρηση & παράδοση Host, επιλογές «Ξανά» και «Περιήγηση» στα Στρατηγικά μαθήματα, νέα καρτέλα Εκδόσεις και σημαντικές διορθώσεις UI.',
      en: 'Synced YouTube video in Shared Analysis, smart Host leave & role transfer, “Again” and “Review” modes in Strategy lessons, the new Patch Notes tab, and key UI fixes.',
    },
    highlights: [
      {
        icon: 'share',
        title: { el: 'Συγχρονισμός YouTube & ελεύθερη προβολή', en: 'YouTube Sync & flexible viewing' },
        desc: {
          el: 'Προαιρετικός συγχρονισμός play/pause και λεπτού για YouTube, συν δυνατότητα να κλείσεις του host και να ανοίξεις δικό σου βίντεο.',
          en: 'Optional play/pause and timestamp sync for YouTube, plus guests can hide the room video and open their own.',
        },
      },
      {
        icon: 'share',
        title: { el: 'Αποχώρηση vs Τερματισμός Host', en: 'Host Leave vs End Session' },
        desc: {
          el: 'Ο host διαλέγει αποχώρηση (αυτόματη μεταφορά στον παλαιότερο), χειροκίνητη παράδοση host ή τερματισμό για όλους.',
          en: 'The host can leave (auto-transferring host to the oldest member), hand off host manually, or end the session for everyone.',
        },
      },
      {
        icon: 'training',
        title: { el: 'Στρατηγικά: «Ξανά» & «Περιήγηση»', en: 'Strategy: “Again” & “Review”' },
        desc: {
          el: 'Ξαναπαίξε ένα μάθημα από την αρχή με όλες τις ασκήσεις ή άνοιξέ το σε ελεύθερη περιήγηση μόλις τις ολοκληρώσεις.',
          en: 'Replay a lesson from move 1 with all exercises fresh, or browse it freely in Review mode once all exercises are completed.',
        },
      },
      {
        icon: 'app',
        title: { el: 'Καρτέλα Εκδόσεις (Patch Notes)', en: 'Patch Notes Tab' },
        desc: {
          el: 'Δες καθαρά τι νέο υπάρχει σε κάθε έκδοση στα Ελληνικά & Αγγλικά — ανοίγει αυτόματα 1 φορά μετά από αναβάθμιση.',
          en: 'See every update clearly in English & Greek — opens automatically once after updating.',
        },
      },
    ],
    sections: [
      {
        category: 'share',
        title: { el: 'Κοινή Ανάλυση & Βίντεο', en: 'Shared Analysis & Video' },
        items: [
          {
            kind: 'new',
            title: { el: 'Συγχρονισμός YouTube (play/pause & λεπτό)', en: 'YouTube sync (play/pause & timestamp)' },
            desc: {
              el: 'Στα κοινά YouTube βίντεο το κουμπί «Συγχρονισμός / Sync» κρατά όλους στο ίδιο σημείο — και όποιος θέλει να πάει μόνος του το απενεργοποιεί με ένα κλικ.',
              en: 'A “Sync” toggle on shared YouTube videos keeps everyone on the same second — turn it off anytime to pause or scrub on your own.',
            },
          },
          {
            kind: 'new',
            title: { el: '2 επιλογές αποχώρησης Host & χειροκίνητη παράδοση', en: 'Host leave options & manual transfer' },
            desc: {
              el: 'Όταν φεύγει ο host επιλέγει «Αποχώρηση» (μεταφορά host στον παλαιότερο συμμετέχοντα) ή «Τερματισμός για όλους» (κλείνει το δωμάτιο και επιστρέφει όλους στην αρχή). Προστέθηκε και «Κάνε host» στο μενού (⋮) κάθε μέλους.',
              en: 'When leaving, the host chooses “Leave session” (auto-transferring host to the oldest member) or “End session for everyone” (closes the room and returns everyone to the start screen). Also adds “Make host” in each member’s menu (⋮).',
            },
          },
          {
            kind: 'fix',
            title: { el: 'Κουμπί «Προβολή» & δικό σου βίντεο για καλεσμένους', en: 'Visible “Watch” button & guest local video' },
            desc: {
              el: 'Διορθώθηκε το λευκό-σε-λευκό κουμπί «Προβολή / Watch» και πλέον όταν ένας καλεσμένος κλείσει (×) το κοινό βίντεο μπορεί να ανοίξει δικό του τοπικό βίντεο ή να επαναφέρει το κοινό.',
              en: 'Fixed the white-on-white “Watch” button, and guests who close (×) the room video can now open their own local video or restore the room video.',
            },
          },
        ],
      },
      {
        category: 'training',
        title: { el: 'Στρατηγικά Μαθήματα', en: 'Strategy Lessons' },
        items: [
          {
            kind: 'new',
            title: { el: 'Ξεχωριστά κουμπιά «Ξανά» και «Περιήγηση»', en: 'Separate “Again” and “Review” buttons' },
            desc: {
              el: 'Το «Ξανά / Again» ξεκινά την παρτίδα από την αρχή με όλες τις ασκήσεις ξανά σαν να μην την έκανες ποτέ, ενώ το «Περιήγηση / Review» εμφανίζεται δίπλα μόλις ολοκληρώσεις όλες τις ασκήσεις για ελεύθερη μελέτη.',
              en: '“Again” restarts the game from the beginning with all exercises fresh, while “Review” appears beside it once all exercises have been completed for free browsing.',
            },
          },
        ],
      },
      {
        category: 'social',
        title: { el: 'Φίλοι & Αποστολή PGN', en: 'Friends & PGN Sharing' },
        items: [
          {
            kind: 'fix',
            title: { el: 'Αυτόματο καθάρισμα ειδοποίησης αιτήματος φιλίας', en: 'Friend request notice auto-cleanup' },
            desc: {
              el: 'Το πράσινο μήνυμα «Στάλθηκε αίτημα φιλίας…» σβήνει πλέον αυτόματα μόλις γίνει αποδοχή/απόρριψη ή μετά από λίγα δευτερόλεπτα αντί να μένει κολλημένο.',
              en: 'The green “Friend request sent…” notice now clears automatically on accept/decline or after a few seconds instead of staying stuck.',
            },
          },
          {
            kind: 'fix',
            title: { el: 'Καθαρά checkboxes στην αποστολή βάσεων PGN', en: 'Crisp checkboxes in PGN send dialog' },
            desc: {
              el: 'Διορθώθηκε το μικροσκοπικό checkbox πνευματικών δικαιωμάτων στο παράθυρο αποστολής PGN σε φίλο ή ομάδα — πλέον είναι ευδιάκριτο, με σωστό μέγεθος και hover/checked πλαίσιο.',
              en: 'Fixed the tiny copyright checkbox in the Send PGN dialog so both checkboxes are crisp, properly sized, and clearly clickable.',
            },
          },
        ],
      },
      {
        category: 'app',
        title: { el: 'Εφαρμογή & Διεπαφή', en: 'App & Interface' },
        items: [
          {
            kind: 'new',
            title: { el: 'Νέα καρτέλα «Εκδόσεις / Patch Notes»', en: 'New “Patch Notes” tab' },
            desc: {
              el: 'Παρουσιάζει καθαρά όλες τις αλλαγές ανά έκδοση στα Ελληνικά & Αγγλικά, με κουκκίδα ειδοποίησης και αυτόματο άνοιγμα 1 φορά μετά από αναβάθμιση.',
              en: 'Shows every release’s changes clearly in English & Greek, with an unread dot and one-time auto-open after updating.',
            },
          },
          {
            kind: 'fix',
            title: { el: 'Καλύτερη προσαρμογή της γραμμής εργαλείων σκακιέρας', en: 'Improved board toolbar responsiveness' },
            desc: {
              el: 'Διορθώθηκε το κόψιμο του κουμπιού «Περισσότερα» στα Ελληνικά σε οθόνες 1920×1080.',
              en: 'Fixed right-edge clipping of the “More” toolbar button on Greek 1920×1080 screens.',
            },
          },
        ],
      },
    ],
  },
  {
    version: '3.0.0',
    date: { el: 'Νοέμβριος 2026', en: 'November 2026' },
    headline: { el: 'Καλώς ήρθες στο Ruru Chess 3.0', en: 'Welcome to Ruru Chess 3.0' },
    subtitle: {
      el: 'Η μεγάλη έκδοση: αυτόνομη desktop εφαρμογή για Windows, ζωντανή Κοινή Ανάλυση με φωνή/κάμερα/βίντεο, Φίλοι & Ομάδες μελέτης, Προετοιμασία αντιπάλου και Watch Live.',
      en: 'The flagship release: standalone Windows desktop app, Live Shared Analysis with voice/camera/video, Friends & Study Teams, Opponent Preparation, and Watch Live.',
    },
    highlights: [
      {
        icon: 'share',
        title: { el: 'Κοινή Ανάλυση & Βίντεο', en: 'Shared Analysis & Video' },
        desc: {
          el: 'Αναλύστε ζωντανά με link, κρυπτογραφημένη φωνή/κάμερα και ενσωματωμένο YouTube, Twitch ή Kick.',
          en: 'Analyze together live via link with encrypted voice/camera and embedded YouTube, Twitch, or Kick.',
        },
      },
      {
        icon: 'social',
        title: { el: 'Φίλοι & Ομάδες Μελέτης', en: 'Friends & Study Teams' },
        desc: {
          el: 'Λίστα φίλων, chat, ομάδες με ρόλους, προσκλήσεις με ένα κλικ και αποστολή PGN βάσεων.',
          en: 'Friends list, chat, teams with roles, one-click invites, and direct PGN database sharing.',
        },
      },
      {
        icon: 'prep',
        title: { el: 'Προετοιμασία & Ζωντανά', en: 'Opponent Prep & Watch Live' },
        desc: {
          el: 'Φάκελος αντιπάλου από τοπικές βάσεις + Lichess/Chess.com και παρακολούθηση live τουρνουά.',
          en: 'Opponent dossier from local databases + Lichess/Chess.com, plus live tournament broadcasts.',
        },
      },
      {
        icon: 'app',
        title: { el: 'Αυτόνομη Εφαρμογή Windows', en: 'Standalone Windows App' },
        desc: {
          el: 'Δικό της παράθυρο χωρίς browser, Light & Dark θέμα, Ελληνικά & Αγγλικά, χωρίς διαφημίσεις.',
          en: 'Native desktop window without browser chrome, Light & Dark themes, English & Greek, zero ads.',
        },
      },
    ],
    sections: [
      {
        category: 'share',
        title: { el: 'Κοινή Ανάλυση & Ενσωματωμένο Βίντεο', en: 'Shared Live Analysis & Video' },
        items: [
          {
            kind: 'new',
            title: { el: 'Ζωντανή ανάλυση με link', en: 'Live analysis via link' },
            desc: {
              el: 'Μοιράσου οποιαδήποτε παρτίδα με ένα link — οι καλεσμένοι μπαίνουν κατευθείαν από τον browser χωρίς λογαριασμό και βλέπουν κινήσεις, βαριάντες, βέλη, σχόλια και τη μηχανή σου σε πραγματικό χρόνο.',
              en: 'Share any game with a link — guests join right from their browser with no account and see moves, variations, arrows, comments, and your engine in real time.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Φωνή, κάμερα & δικαιώματα host', en: 'Voice, camera & host controls' },
            desc: {
              el: 'Κρυπτογραφημένη φωνή και κάμερα με ένταση ανά άτομο, καρφίτσωμα κάμερας, κλείδωμα δωματίου και έλεγχο ποιος κάνει αλλαγές ή ανοίγει κάμερα.',
              en: 'End-to-end encrypted voice and camera with per-person volume, camera pinning, room lock, and controls for who can edit or use camera.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Πάνελ βίντεο YouTube, Twitch & Kick', en: 'YouTube, Twitch & Kick video panel' },
            desc: {
              el: 'Άνοιξε βίντεο ή live μετάδοση δίπλα στη σκακιέρα σε απλές παρτίδες ή στην Κοινή Ανάλυση («Για όλους» ή «Μόνο για μένα»).',
              en: 'Watch broadcasts or lessons right next to the board in solo games or Shared Analysis (“For everyone” or “Only for me”).',
            },
          },
          {
            kind: 'new',
            title: { el: 'Σύνδεση Ζωντανών (Watch Live) ↔ Κοινή Ανάλυση', en: 'Watch Live ↔ Shared Analysis' },
            desc: {
              el: 'Διάλεξε οποιαδήποτε live παρτίδα τουρνουά και άνοιξέ την κατευθείαν σε Κοινή Ανάλυση με συγχρονισμένα ζωντανά ρολόγια.',
              en: 'Pick any live tournament game and open it directly in Shared Analysis with synchronized live clocks.',
            },
          },
        ],
      },
      {
        category: 'social',
        title: { el: 'Φίλοι & Ομάδες Μελέτης', en: 'Friends & Study Teams' },
        items: [
          {
            kind: 'new',
            title: { el: 'Προαιρετικός λογαριασμός Φίλων (16+)', en: 'Optional Friends account (16+)' },
            desc: {
              el: 'Χωρίς email ή κωδικό (μόνο κωδικός ανάκτησης), με μόνιμη λίστα φίλων, live κατάσταση, άμεσο chat και προσκλήσεις με ένα κλικ σε παρτίδα ή κοινή ανάλυση.',
              en: 'No email or password (recovery code only), with a permanent friends list, live presence, direct chat, and one-click invites to play or analyze.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Ομάδες μελέτης & αποστολή PGN', en: 'Study teams & PGN file sharing' },
            desc: {
              el: 'Φτιάξε ομάδες με ρόλους (ιδιοκτήτης, προπονητής, μέλος), ομαδικό chat, κοινή ανάλυση ομάδας και αποστολή βάσεων ή επιλεγμένων παρτίδων ως PGN με εισαγωγή με ένα κλικ.',
              en: 'Create teams with roles (owner, coach, member), team chat, team shared analysis, and send databases or selected games as PGN with one-click import.',
            },
          },
        ],
      },
      {
        category: 'db',
        title: { el: 'Βάσεις Δεδομένων & Ανάλυση με Μηχανή', en: 'Databases & Engine Analysis' },
        items: [
          {
            kind: 'new',
            title: { el: 'Άνοιγμα .cbh, .cbv, .si4 & .pgn (και σε .7z/.zip)', en: 'Open .cbh, .cbv, .si4 & .pgn (even in .7z/.zip)' },
            desc: {
              el: 'Διάβασε βάσεις PGN, ChessBase και Scid τοπικά χωρίς να αλλάζουν τα αρχικά αρχεία, με γρήγορα ευρετήρια για εκατομμύρια παρτίδες και εξαγωγή PGN όποτε θέλεις.',
              en: 'Read PGN, ChessBase, and Scid files locally without altering originals, with fast indexes for millions of games and standard PGN export anytime.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Προχωρημένη αναζήτηση & καθάρισμα βάσεων', en: 'Advanced search & database cleanup' },
            desc: {
              el: 'Αναζήτηση με παίκτη, Elo, ECO, έτος, ακριβή θέση, δομή πιονιών, υλικό ή ελιγμούς κομματιών, εντοπισμός διπλών παρτίδων και ενοποίηση ονομάτων.',
              en: 'Search by player, Elo, ECO, year, exact position, pawn structure, material balance, or piece maneuvers, plus duplicate detection and name cleanup.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Πλήρης ανάλυση UCI (Stockfish, Lc0, Maia)', en: 'Full UCI analysis (Stockfish, Lc0, Maia)' },
            desc: {
              el: 'Πολλές γραμμές ανάλυσης, δεύτερη μηχανή, μπάρα αξιολόγησης, βέλη στη σκακιέρα, αυτόματο blunder check με ακρίβεια & γράφημα, δέντρο ανοιγμάτων, εύρεση καινοτομίας και Syzygy 7 κομματιών.',
              en: 'Multi-line analysis, second engine, evaluation bar, board arrows, full-game blunder check with accuracy & graph, opening reference tree, novelty finder, and 7-piece Syzygy tablebases.',
            },
          },
        ],
      },
      {
        category: 'prep',
        title: { el: 'Προετοιμασία Αντιπάλου, Ζωντανά & Βιβλία PDF', en: 'Opponent Prep, Watch Live & PDF Books' },
        items: [
          {
            kind: 'new',
            title: { el: 'Προετοιμασία για αντίπαλο', en: 'Prepare for opponent' },
            desc: {
              el: 'Συνδύασε τις τοπικές σου βάσεις με δημόσια προφίλ Lichess και Chess.com σε έναν ενιαίο φάκελο με ποσοστά Λευκών/Μαύρων, γράφημα Elo και διαδραστικό δέντρο ανοιγμάτων.',
              en: 'Combine local databases with public Lichess and Chess.com accounts into one dossier with White/Black scores, Elo chart, and an interactive opening repertoire tree.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Ζωντανά τουρνουά (Watch Live) & Παίξε με φίλο', en: 'Watch Live tournaments & Play a friend' },
            desc: {
              el: 'Παρακολούθησε live παρτίδες μεγάλων τουρνουά με πραγματικά ρολόγια, άνοιξέ τες με ένα κλικ σε ανάλυση ή Κοινή Ανάλυση, ή προκάλεσε φίλο με link από οποιονδήποτε browser.',
              en: 'Follow major live tournaments with real clocks, open any game into Stockfish or Shared Analysis in one click, or challenge a friend by link in any browser.',
            },
          },
          {
            kind: 'new',
            title: { el: 'Βιβλίο σε βάση (PDF σε παρτίδες)', en: 'Book to database (PDF importer)' },
            desc: {
              el: 'Μετάτρεψε τα ψηφιακά σου σκακιστικά PDF (και βασικό OCR για σκαναρισμένες σελίδες) σε βάσεις με βαριάντες, σχόλια και λειτουργία ασκήσεων — 100% τοπικά.',
              en: 'Turn your digital chess PDF books (plus basic OCR for scanned pages) into playable databases with variations, commentary, and exercise mode — 100% locally.',
            },
          },
        ],
      },
      {
        category: 'training',
        title: { el: 'Βελτίωση, Μαθήματα & Bots', en: 'Training, Lessons & Bots' },
        items: [
          {
            kind: 'new',
            title: { el: 'Τακτική, Στρατηγική & Φινάλε', en: 'Tactics, Strategy & Endgames' },
            desc: {
              el: 'Προσαρμοστική τακτική Glicko-2 (επανάληψη, χρονομετρημένα, streak, ημερήσιο puzzle), 50 διαδραστικά μαθήματα στρατηγικής και 36 μαθήματα φινάλε με drills.',
              en: 'Adaptive Glicko-2 tactics (spaced repetition, timed runs, streaks, daily puzzle), 50 interactive strategy lessons, and 36 endgame lessons & drills.',
            },
          },
          {
            kind: 'new',
            title: { el: '10 Bots & εκπαίδευση ρεπερτορίου', en: '10 Bots & opening repertoire trainer' },
            desc: {
              el: 'Παίξε με 10 ανθρώπινα bots (και προαιρετικά δίκτυα Maia) ή εξάσκησε το δικό σου ρεπερτόριο ανοιγμάτων από οποιαδήποτε βάση σου.',
              en: 'Play against 10 human-like bots (plus optional Maia networks) or drill your own opening repertoire from any of your databases.',
            },
          },
        ],
      },
      {
        category: 'app',
        title: { el: 'Εφαρμογή & Εμπειρία Χρήσης', en: 'Desktop App & Experience' },
        items: [
          {
            kind: 'improved',
            title: { el: 'Αυτόνομο παράθυρο Windows, θέματα & γλώσσες', en: 'Standalone Windows app, themes & languages' },
            desc: {
              el: 'Καθαρό desktop παράθυρο (καρτέλες ή ξεχωριστά παράθυρα), Light & Dark θέμα, Ελληνικά & Αγγλικά, επιλογή σημειογραφίας, μενού Προβολή, Οδηγός νέου χρήστη και συντομεύσεις (?).',
              en: 'Clean native desktop window (tabs or separate windows), Light & Dark themes, English & Greek UI and notation, customizable View menu, Getting Started Guide, and shortcuts menu (?).',
            },
          },
          {
            kind: 'improved',
            title: { el: 'Δωρεάν, ανοιχτού κώδικα & με σεβασμό στο απόρρητο', en: 'Free, open-source & privacy-first' },
            desc: {
              el: 'Χωρίς διαφημίσεις, συνδρομές ή τηλεμετρία. Οι βάσεις σου μένουν τοπικά στον υπολογιστή σου.',
              en: 'No ads, subscriptions, or telemetry. Your databases stay locally on your computer.',
            },
          },
        ],
      },
    ],
  },
];

/** Η νεότερη έκδοση που έχει καταχωρηθεί στις σημειώσεις εκδόσεων. */
export const latestReleaseVersion = (): string => RELEASE_NOTES[0]?.version ?? '';

/** a > b (μόνο οι τρεις αριθμοί) */
function newerVersion(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

/**
 * Μετά από αναβάθμιση: οι εκδόσεις ανάμεσα σε αυτή που είχε δει ο χρήστης (`seen`) και την τρέχουσα, νεότερη πρώτη,
 * για να φανούν κάτω από την τρέχουσα (από την 3.1.0 στην 3.2.1: η 3.2.0). Χωρίς `seen`: όσες της ίδιας σειράς (3.2.x).
 */
export function notesSince(current: string, seen?: string | null): ReleaseNote[] {
  const cur = current.split('-')[0];
  const series = cur.split('.').slice(0, 2).join('.') + '.';
  return RELEASE_NOTES.filter((r) => newerVersion(cur, r.version) && (seen ? newerVersion(r.version, seen.split('-')[0]) : r.version.startsWith(series)));
}

/** Βρίσκει την εγγραφή για συγκεκριμένη έκδοση (ή επιστρέφει τη νεότερη). */
export function findReleaseNote(version?: string | null): ReleaseNote {
  if (version) {
    const clean = version.split('-')[0];
    const hit = RELEASE_NOTES.find((r) => r.version === version || r.version === clean);
    if (hit) return hit;
  }
  return RELEASE_NOTES[0];
}

/**
 * Πότε πρέπει να ανοίξει αυτόματα (1 φορά) το παράθυρο «Τι νέο υπάρχει»:
 * - Ποτέ σε δευτερεύοντα παράθυρα (`isPopup`) ή αν απενεργοποιήθηκε (`off`).
 * - Ποτέ αν ο χρήστης έχει ήδη δει την τρέχουσα έκδοση (`seenVersion === latest`).
 * - Πάντα σε αναβάθμιση (όταν υπάρχει παλιότερο `seenVersion`).
 * - Στην πρώτη φορά χωρίς `seenVersion`: μόνο αν ο χρήστης έχει ήδη περάσει τον αρχικό Οδηγό (ώστε να μη συγκρούεται με το «Καλώς ήρθες» νέου χρήστη).
 */
export function shouldAutoShowReleaseNotes(opts: {
  appVersion: string | null | undefined;
  seenVersion: string | null | undefined;
  isPopup: boolean;
  off?: boolean;
  guideWelcomeDone: boolean;
}): boolean {
  if (opts.isPopup || opts.off) return false;
  const current = opts.appVersion?.split('-')[0]?.trim();
  const latest = latestReleaseVersion();
  if (!current || !latest) return false;
  // αν η εγκατεστημένη έκδοση έχει ήδη ιδωθεί, δεν ξανανοίγει
  if (opts.seenVersion === current || opts.seenVersion === latest) return false;
  // αναβάθμιση από παλιότερη έκδοση που είχε καταγράψει seenVersion: εμφάνιση αμέσως
  if (opts.seenVersion) return true;
  // πρώτη φορά που υπάρχει η λειτουργία: εμφάνιση μόνο αφού έχει τελειώσει/κλείσει ο αρχικός Οδηγός
  return opts.guideWelcomeDone;
}
