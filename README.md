<div align="center">

<img src="public/icon.png" alt="Ruru Chess" width="84" height="84">

# Ruru Chess

Free, open-source chess database, live shared analysis, book study, screen scanner, and offline game review for Windows, macOS, and Linux.

[![Latest Release](https://img.shields.io/github/v/release/RuruChess/ruru-chess?color=175cd3&label=Release)](https://github.com/RuruChess/ruru-chess/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-1e293b)](https://ruruchess.com/#download)
[![License](https://img.shields.io/badge/License-GPL--3.0%20%2F%20AGPL--3.0-1e7e4a)](LICENSE)
[![Website](https://img.shields.io/badge/Website-ruruchess.com-c97e0f)](https://ruruchess.com/)

[Download (Windows / macOS / Linux)](https://github.com/RuruChess/ruru-chess/releases/latest) · [Website (English)](https://ruruchess.com/) · [Ιστοσελίδα (Ελληνικά)](https://ruruchess.com/el/) · [Shared Live Analysis](https://ruruchess.com/live-chess-analysis/)

[Video Tour, Part 1](https://youtu.be/YMHT8N0o0So) · [Live Analysis & Teams, Part 2](https://youtu.be/x8G3wYcd5SQ) · [Books, PDF & EPUB, Part 3](https://youtu.be/92ygwaQ056g) · [Opponent Prep & OTB, Part 4](https://youtu.be/kjeWCzy4kdY) · [Sync, Coach & Lichess Studies, Part 5](https://youtu.be/e2Clo06JKi4)

</div>

---

<p align="center">
  <img src="site/src/img/analysis-en.webp" alt="Ruru Chess multi-line Stockfish analysis with board arrows, evaluation bar, and figurine notation" width="960">
</p>

Ruru Chess is a desktop chess workspace for Windows, macOS, and Linux built around a local SQLite database. It opens .pgn, .cbh, .cbv, .si4, .si5, and .hce files read-only (PGN and Scid also inside .7z and .zip archives; you bring your own files, not affiliated with ChessBase GmbH or HIARCS) and includes live shared analysis rooms, private tournaments, PDF and DRM-free EPUB book study, a screen scanner, offline game review with Stockfish/Lc0/Maia, an optional AI assistant, an OTB tournament finder, and training tools. No ads, subscriptions, or telemetry.

## What's New in v4.2.0

- 10 interface languages (English, Greek, French, German, Spanish, Russian, Ukrainian, Turkish, Uzbek, and Chinese) across both the desktop app and browser guest rooms.
- Read-only Scid 5 (.si5) support, 1-click Lichess study import into a local database, Lichess/Chess.com date-range history sync (1 month to All), player/site/event autofill, and a bulk Name Editor.
- Live Shared Analysis upgrades: multiple simultaneous cameras, Raise Hand for group lessons, a host toggle to hide notation from viewers, plus takebacks, chat, and 1-click game saving in Play a Friend.
- Book to Database & OCR: optional PP-DocLayout-S page-layout model (4.9 MB ONNX) for multi-column scans, Header Snip for reading player and event headers off a page, and 35+ parser fixes from `@DarcioAlberico` (plus UI and sync fixes from `@amatya-aditya`).
- New Coordinate Trainer and Opening Trainer, mouse-wheel move navigation over the board, and a collapsible game header.

Full notes: [v4.2.0 release](https://github.com/RuruChess/ruru-chess/releases/tag/v4.2.0).

## Screenshots

| Shared Live Analysis & Video | Opponent Preparation |
| :---: | :---: |
| <img src="site/src/img/share-en.webp" alt="Shared live chess analysis with encrypted WebRTC voice, camera, shared engine, and embedded video" width="460"> | <img src="site/src/img/prep-en.webp" alt="Opponent preparation combining local FIDE/OTB databases with Lichess and Chess.com handles" width="460"> |
| **Opening Reference & Move Stats** | **Library, Friends & Study Teams** |
| <img src="site/src/img/reference-en.webp" alt="Opening reference tab with move frequency, win/draw/loss bars, and Elo performance" width="460"> | <img src="site/src/img/friends-en.webp" alt="Chess database library with Friends and Study Teams sidebar and direct PGN import" width="460"> |

## Download & Install

- **Windows:**
  - Installer (`Ruru-Chess-Setup.exe`): standalone Windows 10/11 (64-bit) installer with bundled Node.js and Electron (no admin rights required) and SHA-256 verified in-app updates.
  - Portable (`Ruru-Chess-Portable.zip`): unzip anywhere and run `Ruru.exe`.
- **macOS (12+):**
  - Apple Silicon (`Ruru-Chess-macOS-arm64.dmg`) and Intel (`Ruru-Chess-macOS-x64.dmg`): drag `Ruru Chess` to `/Applications`. Because the app is not notarized by Apple yet, if macOS reports it is damaged or cannot be opened, run once in Terminal:
    ```bash
    xattr -cr "/Applications/Ruru Chess.app"
    ```
- **Linux (x64 & arm64):**
  - AppImage (`Ruru-Chess-Linux-x64.AppImage` / `arm64.AppImage`): mark executable (`chmod +x`) and run.
  - Debian / Ubuntu (.deb): install with `sudo apt install ./Ruru-Chess-Linux-x64.deb`.
- **Checksums:** `SHA256SUMS.txt` is published on every GitHub Release.

## Features & Guides

- [Local Chess Database (.pgn, .cbh, .cbv, .si4, .si5, .hce)](https://ruruchess.com/open-cbh-cbv-files/): SQLite indexes with configurable position depth (12 moves to full game), search by player, Elo, ECO, exact position, pawn structure, material, or maneuvers, Stockfish/Lc0/Maia analysis, 7-piece Syzygy tablebases, position setup from an image, [Lichess study import & online game sync](https://ruruchess.com/lichess-study-to-pgn-database/), and PGN export. ([Mac & Linux guide](https://ruruchess.com/chessbase-alternative-mac-linux/))
- [Live Shared Analysis & Video](https://ruruchess.com/live-chess-analysis/): host a shared analysis room on `play.ruruchess.com` where guests join in any browser without an account. Includes synced moves, variations, arrows, shared host engine, encrypted WebRTC voice and multi-camera video, Raise Hand, Hide notation, synced YouTube/Twitch/Kick playback, and optional Friends & Study Teams (16+).
- Private Tournaments & Play: Swiss, round-robin, knockout, and double knockout for friends, a club, or a class, with bots as players, live bot games, printed pairings and standings, and the games in a local database. Names and results stay on your computer. Play a friend, a team, or anyone by link, QR code, or short code.
- [PDF/EPUB Book Study, Book to Database & Screen Snip](https://ruruchess.com/pdf-chess-book-to-pgn/): read PDF and DRM-free EPUB books you own beside the board, convert them locally into playable databases (with variations, commentary, exercise mode, Greek and German notation, native macOS Vision OCR, optional PP-DocLayout-S layout model, and optional Scan Packs for Windows, Linux, and Apple Silicon), or use [Global Desktop Screen Snip](https://ruruchess.com/chess-screen-scanner-fen-pgn/) to capture diagrams and multi-page move lists from anywhere on screen.
- [Offline Full Game Review Coach & Bots](https://ruruchess.com/free-chess-game-review/): two-pass parallel Stockfish review with a deterministic board-verified Ruru Coach (no LLM), Game Story, phase accuracy, move quality badges (including `□` only-move), "Practise my mistakes", and 10 human-like bots plus Maia.
- [OTB Tournaments Finder & Opponent Prep](https://ruruchess.com/otb-chess-tournaments/): browse European OTB tournaments with personal entry fee calculation (by Elo, title, age, early-bird deadlines, and "Offers for me" across 79 currencies, with .ics export; always confirm details in the official brochure), and load Chess-Results .xlsx lists locally for 1-click [Opponent Prep](https://ruruchess.com/chess-opponent-preparation/) across FIDE/OTB, Lichess, and Chess.com.
- Repertoire Builder: pick a position, a rating, and a style, and Ruru combines Leela, Maia, Stockfish, Lichess statistics, and specialists found in your own database into a repertoire with chapters you can train.
- AI Assistant (optional, off by default): ask about your databases, the position on the board, or OTB events, with your own key (Gemini, OpenAI, Anthropic, OpenRouter) or a model on your computer (Ollama, LM Studio). A local MCP server, also off by default, lets AI programs on the same computer read your databases and engine analysis; every change needs your approval in the app.
- Training, Watch Live & Themes: 11 interface languages, Glicko-2 tactics trainer with spaced repetition, Coordinate Trainer, Opening Trainer, 50 strategy lessons, 36 endgame lessons and engine drills, Watch Live tournament broadcasts, UI Zoom, customizable tabs, and classic/wood board themes.

## Run from Source

Requires Node.js 24.11+ (https://nodejs.org). See [CONTRIBUTING.md](CONTRIBUTING.md) if you want to submit a fix or improvement.

```bash
npm install
npm run build
npm start
```

Or double-click `Ruru.cmd` on Windows.

- Local server listens only on `http://127.0.0.1:4747`.
- Development mode with hot reload: `npm run dev` (`http://127.0.0.1:5317`).
- Tests and typecheck: `npm run typecheck`, `npm test`, `npm run smoke`, `npm run e2e`.

## Packaging & Website

- Windows release: `node scripts/make-release.mjs` builds `Ruru-Chess-Setup.exe`, `Ruru-Chess-Portable.zip`, and `SHA256SUMS.txt` into `release/ruru`.
- macOS release (on macOS): `node scripts/make-release-mac.mjs` builds `Ruru-Chess-macOS-<arch>.dmg` and `SHA256SUMS.txt` into `release/ruru-mac`.
- Linux release (on Linux): `node scripts/make-release-linux.mjs` builds `Ruru-Chess-Linux-<arch>.AppImage`, `Ruru-Chess-Linux-<arch>.deb`, and `SHA256SUMS.txt` into `release/ruru-linux`.
- Static website: `node scripts/build-site.mjs --check` builds the English (`/`) and Greek (`/el/`) site (guides, `sitemap.xml`, `robots.txt`, `_headers`, and `llms.txt`) into `site/dist`.

## Data Storage

- Databases are stored locally in `Documents\Ruru\*.kbdb` (SQLite) alongside position/opening indexes (`*.pos`, `*.tree`).
- Settings and catalog metadata live in a hidden subfolder inside your databases folder.
- Your original PGN, ChessBase, Scid, and HIARCS files are never modified; use Export PGN anytime.

## Privacy, Terms & Licenses

- Privacy Policy: [PRIVACY.md](PRIVACY.md) (English & Greek)
- Terms of Use: [TERMS.md](TERMS.md) (English & Greek)
- Third-Party Credits & Notices: [CREDITS.md](CREDITS.md) · [licenses/NOTICES.txt](licenses/NOTICES.txt)

## Code Signing Policy

- Status: Windows release binaries are currently unsigned while applying for free open-source code signing through [SignPath Foundation](https://signpath.org/). Once approved, official Windows releases will be signed via [SignPath.io](https://signpath.io/) with a certificate issued by SignPath Foundation.
- Build & Origin: Official release artifacts are built cleanly from this public repository via GitHub Actions on GitHub-hosted runners ([`.github/workflows/release.yml`](.github/workflows/release.yml)), with SHA-256 checksums published on each release.
- Scope: Only the packaged Windows application binaries (`Ruru.exe` and `Ruru-Chess-Setup.exe`) will be signed. Bundled third-party CLI tools (`node.exe`, `7za.exe`) are not re-signed.
- Team & Approval: Repository maintainer and signing approver is `@bapoliss` (with 2FA enabled on GitHub and SignPath). Every release signing request requires manual approval.
- Privacy & Behavior: Ruru Chess has no ads, analytics, or telemetry. Databases stay local; all optional network connections (such as update checks and tablebase queries, and how to disable them) are documented in [PRIVACY.md](PRIVACY.md).

---

Ruru Chess is licensed under [GPL-3.0-or-later](LICENSE), with components under [AGPL-3.0](licenses/AGPL-3.0.txt) from Lichess, provided with no warranty. Ruru Chess is not affiliated with ChessBase GmbH, HIARCS, Lichess, Chess.com, FIDE, YouTube, Twitch, Kick, Stockfish, GitHub, or any other mentioned service; all trademarks belong to their respective owners.
