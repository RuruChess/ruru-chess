<div align="center">

<img src="public/icon.png" alt="Ruru Chess" width="84" height="84">

# Ruru Chess

**Free, open-source chess database, analysis, opponent prep, and live shared study app for Windows 10 & 11.**

[![Latest Release](https://img.shields.io/github/v/release/RuruChess/ruru-chess?color=175cd3&label=Release)](https://github.com/RuruChess/ruru-chess/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20(64--bit)-1e293b)](https://ruruchess.com/#download)
[![License](https://img.shields.io/badge/License-GPL--3.0%20%2F%20AGPL--3.0-1e7e4a)](LICENSE)
[![Website](https://img.shields.io/badge/Website-ruruchess.com-c97e0f)](https://ruruchess.com/)

[Download for Windows](https://github.com/RuruChess/ruru-chess/releases/latest) · [Website (English)](https://ruruchess.com/) · [Ιστοσελίδα (Ελληνικά)](https://ruruchess.com/el/) · [Shared Live Analysis](https://ruruchess.com/live-chess-analysis/)

[Video Tour — Part 1 (YouTube)](https://youtu.be/YMHT8N0o0So) · [Live Analysis, Play a Friend & Teams — Part 2 (YouTube)](https://youtu.be/x8G3wYcd5SQ) · [Books, PDF Study & EPUB — Part 3 (YouTube)](https://youtu.be/92ygwaQ056g)

</div>

---

<p align="center">
  <img src="site/src/img/analysis-en.webp" alt="Ruru Chess multi-line Stockfish analysis with board arrows, evaluation bar, and figurine notation" width="960">
</p>

**Ruru Chess** opens **PGN**, **ChessBase (`.cbh`, `.cbv`)**, and **Scid (`.si4`)** databases directly on your computer (read-only, even inside `.7z` or `.zip` archives) and brings Stockfish/Lc0/Maia analysis, live shared study with voice & video, opponent preparation, friends & study teams, Watch Live tournaments, tactics, lessons, local PDF & EPUB chess book import, and side-by-side PDF study into one fast standalone Windows app. No ads, no subscriptions, and no telemetry.

## What's New in v3.3.0

- **Study a PDF side by side:** a new **Books** tab opens your PDF chess book in an offline panel next to the board. One click on a diagram sets up its position (or crop it yourself), **Import pages** brings up to 20 pages of moves to the board, and multi-page **Snip** reads digital text or high-resolution OCR. Moves-only option, named bookmarks with “← p. X” return, and a per-PDF study database (Save & New, Save all, ◀ ▶).
- **EPUB support:** “Book to database” now reads DRM-free EPUB books, plus much better reading of scanned PDFs and endgame diagrams.
- **Merge games:** combine many games from the game list into one, with all variations and sub-variations (the originals stay untouched).
- **Move evaluation colours:** !! gold, ! green, !? blue, ?! amber, ? orange, ?? red in the notation, with a badge on the board (hidden in Training).
- **Openings explorer improvements:** flip the board, double-click to open a game, optional engine, and your line and orientation are kept when you switch tabs.
- **Set up position:** new flip-board button. **Fix:** right-click actions in the game list act at once on the right game.

Full notes: [v3.3.0 release](https://github.com/RuruChess/ruru-chess/releases/tag/v3.3.0).

## Screenshots

| Shared Live Analysis & Video | Opponent Preparation |
| :---: | :---: |
| <img src="site/src/img/share-en.webp" alt="Shared live chess analysis with encrypted WebRTC voice, camera, shared engine, and embedded video" width="460"> | <img src="site/src/img/prep-en.webp" alt="Opponent preparation combining local FIDE/OTB databases with Lichess and Chess.com handles" width="460"> |
| **Opening Reference & Move Stats** | **Library, Friends & Study Teams** |
| <img src="site/src/img/reference-en.webp" alt="Opening reference tab with move frequency, win/draw/loss bars, and Elo performance" width="460"> | <img src="site/src/img/friends-en.webp" alt="Chess database library with Friends and Study Teams sidebar and direct PGN import" width="460"> |

## Download & Install

- **Installer (`Ruru-Chess-Setup.exe`)** — standalone Windows installer (bundles Node.js and Electron, no admin rights required). During setup you choose whether to download Stockfish on first launch. No game database is bundled. From v3.2.1 on, installed copies can automatically download new releases (SHA-256 verified) and update with one click (configurable in Settings).
- **Portable (`Ruru-Chess-Portable.zip`)** — unzip anywhere and run `Ruru.exe`.
- **Checksums (`SHA256SUMS.txt`)** — SHA-256 verification hashes for every release file (each release also links to its VirusTotal scan).
- **v3.3.0 SHA-256:** `Ruru-Chess-Setup.exe` `2a8d2a2bb25cd709c1d3d442363be1fe12046b77b75acda98013019485627159` · `Ruru-Chess-Portable.zip` `b1c0292836db50524c09e8ab43f3d7f221d74e5311888e7702f1c64d7e321be0`

## Features & Guides

- **[Shared Live Analysis & Video](https://ruruchess.com/live-chess-analysis/):** Analyze games live with a link on `play.ruruchess.com` — guests join from their browser with no account and can move pieces, explore variations, draw arrows, and see your host engine in real time. Includes end-to-end encrypted WebRTC voice/camera, chat, and an embedded YouTube/Twitch/Kick video panel inside Ruru (“For everyone” or “Only for me”).
- **[Local Databases & Search](https://ruruchess.com/free-chess-database-windows/):** Fast SQLite indexes for millions of games; search by player, Elo, ECO, year, exact position, pawn structure, material balance, or piece maneuvers; duplicate detection and database cleanup.
- **[Open `.cbh`, `.cbv`, `.si4` & `.pgn` Files](https://ruruchess.com/open-cbh-cbv-files/):** Read `.pgn`, `.cbh` (with comments, variations, symbols, arrows), `.cbv`, and `.si4` files without modifying originals — even inside `.7z` or `.zip` archives — and export standard PGN anytime.
- **[Offline Analysis & Stockfish GUI](https://ruruchess.com/stockfish-gui-windows/):** Multi-line UCI engine analysis (Stockfish, Lc0, Maia), second engine, threat display, evaluation bar, board arrows, full-game blunder check with accuracy & ACPL graph, opening reference tree, novelty finder, and optional 7-piece Syzygy endgame tablebases.
- **[Opponent Preparation](https://ruruchess.com/chess-opponent-preparation/):** Combine local FIDE/OTB databases with public Lichess and Chess.com usernames you enter into one opponent dossier with White/Black scores, Elo chart, and an interactive opening repertoire tree.
- **[Books: Study a PDF & Book to Database](https://ruruchess.com/pdf-chess-book-to-pgn/):** Study a PDF chess book next to the board, or import digital PDF and DRM-free EPUB chess books you own (plus Windows OCR or an optional improved scanned-book reader downloaded locally inside the app) into playable databases with variations, commentary, and exercise training mode — 100% locally on your PC.
- **Friends & Study Teams:** Optional account (no email or password, 16+) for a permanent friends list and study teams with roles, live presence, chat, direct PGN file sharing with one-click import, and one-click invites to play or analyze together.
- **Watch Live & Play a Friend:** Follow live chess tournaments with real clocks, open any live game for Stockfish analysis or one-click Shared analysis, or challenge a friend by link in any browser.
- **Training & Bots:** Adaptive Glicko-2 tactics trainer with spaced repetition, timed runs, streaks, cycles, and daily puzzle; 50 interactive strategy lessons; 36 endgame lessons & engine drills; and 10 human-like bots (plus optional Maia networks).
- **Languages, Sounds & Themes:** English and Greek UI, figurine / English / Greek notation, custom real-chessboard **Ruru** sounds (plus upload your own audio files), light & dark themes, multi-window or tabbed layout, and a built-in Feedback button.

## Run from Source

Requires **Node.js 24+** (https://nodejs.org).

```bash
npm install
npm run build
npm start
```

Or double-click `Ruru.cmd` on Windows.

An experimental macOS compatibility port (Apple Silicon) can be built as a self-contained, ad-hoc signed application and DMG:

```bash
npm run build:mac
```

The artifacts are written to `release/macos`. Developer ID signing and notarization are not included.

For macOS requirements, feature status and known limitations, see [README_macOS.md](README_macOS.md). The implementation record is in [README_macOS_changes.md](README_macOS_changes.md). This branch preserves the original shared Greek messages and database/importer implementations, and bundles offline diagram classification for scanned PDFs on macOS. Other independent features are maintained separately in a private development repository.

- Local server listens only on `http://127.0.0.1:4747`.
- Development mode with hot reload: `npm run dev` (`http://127.0.0.1:5317`).
- Run tests: `npm test` (`npm run typecheck`, `npm run smoke`, `npm run e2e`).

## Packaging & Website

- **Release package:** `node scripts/make-release.mjs` builds `Ruru-Chess-Setup.exe`, `Ruru-Chess-Portable.zip`, and `SHA256SUMS.txt` into `release/ruru`.
- **Static website:** `node scripts/build-site.mjs --check` builds the English (`/`) and Greek (`/el/`) site (including feature guides, `sitemap.xml`, `robots.txt`, `_headers`, and `llms.txt`) into `site/dist`.

## Data Storage

- Databases are stored locally in `Documents\Ruru\*.kbdb` (SQLite) alongside position/opening indexes (`*.pos`, `*.tree`).
- Settings and catalog metadata live in a hidden subfolder inside your databases folder.
- Your original PGN / ChessBase / Scid files are never modified; use **Export PGN** anytime.

## Privacy, Terms & Licenses

- **Privacy Policy:** [PRIVACY.md](PRIVACY.md) (English & Greek)
- **Terms of Use:** [TERMS.md](TERMS.md) (English & Greek)
- **Third-Party Credits & Notices:** [CREDITS.md](CREDITS.md) · [licenses/NOTICES.txt](licenses/NOTICES.txt)

## Code Signing Policy

- **Status:** Windows release binaries are currently unsigned while applying for free open-source code signing through [SignPath Foundation](https://signpath.org/). Once approved, official Windows releases will be signed via [SignPath.io](https://signpath.io/) with a certificate issued by SignPath Foundation.
- **Build & Origin:** Starting with the next release (after `v3.0.0`, which was built locally before CI was added), official release artifacts are built cleanly from this public repository via GitHub Actions on GitHub-hosted `windows-latest` runners ([`.github/workflows/release.yml`](.github/workflows/release.yml)).
- **Scope:** Only our packaged application binaries (`Ruru.exe` and `Ruru-Chess-Setup.exe`) will be signed. Bundled third-party CLI tools (`node.exe`, `7za.exe`) are not re-signed.
- **Team & Approval:** Repository maintainer and signing approver is `@bapoliss` (with 2FA enabled on GitHub and SignPath). Every release signing request requires manual approval.
- **Privacy & Behavior:** Ruru Chess has no ads, no analytics, and no telemetry. Databases stay local; all network connections (including default features such as update checks and tablebase queries, and how to disable them) are documented in [PRIVACY.md](PRIVACY.md).

---

Ruru Chess is licensed under **[GPL-3.0-or-later](LICENSE)**, with components under **[AGPL-3.0](licenses/AGPL-3.0.txt)** from Lichess, provided with no warranty. Ruru Chess is not affiliated with ChessBase GmbH, Lichess, Chess.com, FIDE, YouTube, Twitch, Kick, Stockfish, GitHub, or any other mentioned service; all trademarks belong to their respective owners.
