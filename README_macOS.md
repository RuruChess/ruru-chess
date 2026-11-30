# Ruru Chess for macOS

This is an initial macOS port of Ruru Chess 3.2.1. The tested target is Apple Silicon (arm64). Windows sources, launchers, installer definitions and release workflow are retained.

See [README_macOS_changes.md](README_macOS_changes.md) for the port's implementation history and file inventory, and [README.md](README.md) for the original project's features, licensing and services.

## Build and run

Building requires macOS, Node.js matching `package.json` (at least 24.11), npm, Apple's command-line tools including Swift, Meson and Ninja. These tools must be available on PATH. Install dependencies before packaging:

```sh
npm ci
npm run build:mac
```

If Electron's runtime was not downloaded by npm, run `node node_modules/electron/install.js` before packaging. The build downloads official Node.js 24.22.1 and Lc0 v0.32.1 sources and their build dependencies. Network access is required on the first build. Subsequent builds can reuse `.tools` caches.

The output is `release/macos/Ruru Chess.app`, `Ruru-Chess-3.2.1-arm64.dmg` and `SHA256SUMS.txt`. The app bundles Node, Electron, native OCR and Lc0; end users do not need the compiler or build tools. No personal databases or engine networks are bundled. The application is ad-hoc signed, not Developer ID signed or notarized.

For browser-based development:

```sh
npm run dev
```

For a production web build and local server:

```sh
npm run build
npm start
```

The server normally listens on `http://127.0.0.1:4747`; Vite development uses port 5317. The packaged Electron app opens its own windows. The Swift OCR executable is created during macOS packaging; running the server directly from a fresh checkout does not build that executable.

## Feature status

“Retained” means the original implementation is included, not that every interaction has been verified on macOS. Automated tests cover shared logic and local routes; they do not establish full desktop or external-service compatibility.

| Original feature | macOS implementation and evidence |
| --- | --- |
| Standalone desktop application | Implemented with Electron, bundled Node and `.app`/DMG packaging. The bundled server was started and its version endpoint and web interface responded. |
| Local database library | Retained. SQLite storage, import, editing, copying, exports, migrations and indexes are covered by automated tests and local smoke checks. |
| PGN, ChessBase and Scid readers | Retained, including `.pgn`, `.cbh`, `.cbv` and `.si4` code. Format tests pass; not every real-world database variant has been tested on macOS. Original encrypted ChessBase limitations remain. |
| HIARCS databases | Read-only `.hce` version 3 import, including mainlines, variations, comments and metadata. Source files remain unchanged. See [README_HCE.md](README_HCE.md) for limits. |
| Archive import | Retained with macOS 7zip-bin. CBV extraction now runs in a cancellable worker with progress reporting, reads/writes blocks incrementally and skips multimedia/unused indexes. Both new-database and existing-database CBV import routes use this path. Archive-related automated tests pass. |
| Search and opening reference | Retained: players, ratings, dates, ECO, positions, material, pawn structures, maneuvers, opening trees and duplicate handling. Local smoke checks cover representative searches. |
| UCI analysis | Retained: engine protocol, multi-PV, game analysis and related shared logic. A native Lc0/Maia UCI search returned a valid move. |
| Stockfish installation | Ported asset selection to the macOS universal archive and added executable permissions. Asset-selection tests pass. Full download/install/use from the packaged UI remains to be verified. |
| Lc0 / Leela / Maia | Native Lc0 v0.32.1 is built from the official source and bundled. The installer reuses existing verified network downloads. macOS uses the BLAS CPU backend. Maia 1500 was tested in isolation and returned `e2e4`; the complete Leela and all-nine-Maia installation has not been exercised end to end. |
| Existing local engines | Preserved. macOS-managed files use a separate `engines/Ruru-Lc0-macOS` directory. Existing engine IDs and the selected default engine are retained during installation. Managed removal is restricted to the managed path. |
| Native file dialogs | The desktop app uses Electron-owned native panels through correlated IPC requests, so the panel belongs to the app window. JavaScript for Automation remains the fallback for a standalone server. Supports the existing open/save, database, Polyglot-book and engine dialog routes. IPC routing and Unicode paths are tested; interactive validation of the new panels remains open. |
| Finder and external links | macOS `open`/Finder reveal paths added; Electron retains its external-link handling. |
| Digital PDF import | Original pdf.js text extraction, chess parsing, diagrams and training conversion retained. Shared import tests pass. |
| Scanned PDF OCR | Native Swift helper uses PDFKit, Vision and AppKit for page rendering, recognition and word boxes through the existing JSON protocol. Helper compilation, startup and app embedding were verified. Recognition quality and coordinate alignment on real scanned PDFs remain unverified. |
| Optional improved scan pack | Original Windows-x64 PP-OCR/ONNX pack remains available on Windows. A corresponding macOS pack is not implemented. |
| Opponent preparation | Local and Lichess/Chess.com implementation retained. External-service workflows have not been verified end to end on macOS. |
| Shared live analysis, voice/video and chat | Original implementation retained. macOS camera/microphone permissions and live multi-user flows need validation. |
| Friends, study teams and file sharing | Original implementation retained. No full macOS account/team/server-service acceptance test has been performed. |
| Watch Live and friend challenges | Original implementation retained. External authentication and browser flows need a macOS audit; Windows-specific fallback code still exists in the Watch Live module. |
| Tactics, lessons, endgames and bots | Original content and shared logic retained, including spaced repetition, collections, timed modes and engine drills. Automated suite passes; full UI/engine-drill coverage is not claimed. |
| Polyglot books and Syzygy support | Original code retained. Native dialogs now accept book/engine files; full manual macOS integration remains open. |
| Themes, notation, sounds and multiple windows | Original web UI and Electron window handling retained. English/Greek UI localization remains available. macOS interaction and audio-device behavior require further acceptance testing. |
| Runtime messages | Many hard-coded Greek server errors and progress messages converted to English. This is not a complete localization of every diagnostic or special-case label. |
| Version checks | Retained; macOS does not receive or execute the Windows installer. Automatic macOS update installation is not implemented. |

## Data and installation isolation

Database selection retains the original Documents/Ruru behavior, including legacy-folder handling. macOS optional application data uses `~/Library/Application Support` unless an explicit `LOCALAPPDATA` environment override is present. Settings remain in the original hidden subfolder inside the database folder.

Lc0 build files live under this checkout's `.tools`; optional installed macOS Lc0 files live in the selected database directory's `engines/Ruru-Lc0-macOS`. Existing system, Homebrew or other application Lc0 installations are not modified by the build. Engine networks are downloaded only through the installation workflow, not silently bundled from personal installations.

## Open work

- Manually validate AppKit dialogs: cancellation, multiple selection, Unicode paths, save extensions and engine selection.
- Test real scanned books, rotated/cropped PDF pages, image orientation, BMP output, word coordinates, cancellation and recognition accuracy. Vision only accepts languages supported by the installed macOS version; requested languages are filtered against that list. English and Greek OCR parity is not guaranteed.
- Complete an end-to-end Stockfish installation and a full Leela/all-Maia network installation, including failures and retries.
- Validate existing-engine protection and managed removal with representative user configurations.
- Test external-service authentication, live events, voice/video, friends, teams and shared study on macOS; replace remaining Windows-only service fallbacks.
- Finish the audit of hard-coded Greek diagnostics, job titles, platform-specific UI descriptions and Windows `.exe` references. There is no German UI localization in this port.
- Add Developer ID signing, hardened-runtime entitlements, notarization and distribution testing. Ad-hoc signature verification does not imply Gatekeeper approval.
- Add Intel/universal releases and a supported minimum macOS target. Only the local Apple Silicon environment has been tested; the current Lc0 build uses host-specific compiler defaults.
- Add macOS release CI and automatic macOS updates; update public website download links when macOS releases are actually published.
- Audit packaged third-party notices, corresponding-source distribution and build reproducibility before public binary distribution. The original license requirements continue to apply.
- Improve the app icon beyond the original 128-pixel source and review standard macOS menus, lifecycle and accessibility.

## Recorded validation

The latest source validation before these documentation changes passed `npm run typecheck` and all 88 test files: 689 tests passed and 4 were skipped. Earlier local smoke checks passed, with engine execution skipped where no engine was present in the temporary profile. The native Lc0/Maia test was separate and used only project-local temporary data. The generated app's ad-hoc signature and DMG checksum were verified.

These results apply to the development machine and tested paths, not a complete certification of all original features or all macOS versions.
