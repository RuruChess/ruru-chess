# macOS port: change record

## HIARCS HCE import follow-up

- Added `src/server/formats/hce.ts`, an independent read-only SQLite HCE configuration-version-3 reader. Supports mainlines, setup positions, nested variations, raw/compressed annotations, Unicode/repeated comments, NAGs, metadata, custom tags and deletion flags. Unknown numeric tags retain `HceTag<number>` names. Unsupported versions fail explicitly; damaged records retain a recoverable mainline and are marked/reported as errors.
- Connected HCE to the existing worker import and indexing pipeline, library validation, browser listings and native file filters on macOS and Windows. Sources are never opened for writing. No user databases are bundled or committed.
- Added synthetic format and full worker-import tests in `tests/hce.test.ts`; documented the observed format and limits in `README_HCE.md`.
- Read 832,898 records across the supplied databases without decoder errors, including all 708,504 MasterBase26 games, all 35,431 TopGames games, all 1,363 AnnotatedBase games, all Chess960 setup/ChestUCI records and 20,000-record samples from each remaining nonempty database. Source sizes and modification times remained unchanged.
- Compared 689 uniquely matched annotated games against the supplied PGN: 688 matched the normalized complete movetext exactly; the remaining game differed in the ordering of two sibling variations. Successfully imported all 1,363 AnnotatedBase games into an isolated Ruru database, including indexes, with zero errors/skips.
- Validation: TypeScript passed; 91 test files passed, with 699 tests passed and 4 skipped. Chess960 castling and additional HCE format versions remain unverified. This adds import only, not HCE editing/export.

Upstream: `RuruChess/ruru-chess`, version 3.2.1. Base commit: `5f5a0467f79c77fcca22751ee014caf05eff8ea7`.

This document records changes made for the initial macOS port, including supporting translations, tests and repository cleanup. See [README_macOS.md](README_macOS.md) for build instructions and feature status. It describes the local port; it does not imply that an upstream pull request has been merged or that a GitHub fork has been published.

## Desktop launcher and packaging

- `package.json`: add `npm run build:mac`; existing Windows scripts remain.
- `scripts/make-macos-release.mjs` (new): build the web UI and Swift helper; assemble Electron into `Ruru Chess.app`; preserve relative framework symlinks; rename the executable; set bundle metadata; create an `.icns` icon; embed native Node, OCR and Lc0; copy server runtime modules; set executable permissions; ad-hoc sign; produce a DMG and SHA-256 file.
- Bundle official Node.js 24.22.1 for the host architecture, verified against its published SHA256SUMS. Copying the Homebrew Node binary proved insufficient because it depends on external Homebrew libraries; the final implementation downloads the standalone official distribution instead.
- `electron/main.cjs`: select the macOS PNG icon and `node/node` executable while preserving `Ruru.ico` and `node.exe` on Windows; reject Windows installer execution outside Windows; translate startup failure messages into English.
- `README.md`: mention the macOS port and build entry point; link the macOS-specific documentation.
- `README_macOS.md` and this document (new): document implementation, validation, limitations and the complete changed-file inventory.

## Native dialogs, links and paths

- `src/server/macos-dialog.cjs` (new): AppKit open/save panels through `osascript -l JavaScript`; pass arguments separately; return selected paths as JSON. Existing dialog kinds cover databases, PGN exports, engines and Polyglot books.
- `src/server/api.ts`: dispatch macOS dialogs to the native helper, parse results and report failures; add Finder directory opening/file reveal; translate dialog filter labels and many API errors to English. Existing PowerShell dialog code remains for Windows.
- `src/server/window.ts`: use `open` for macOS browser fallback and external links, with Linux `xdg-open` fallback; retain Windows launching branches and Electron delegation.
- `src/server/rename.ts`: use `~/Library/Application Support` for macOS optional application data, honoring explicit environment overrides and retaining Windows behavior.
- `src/server/paths.ts`: translate quick-folder labels. Existing data layout and legacy directory discovery remain.

## Engines and updates

- `src/server/downloads.ts`: add macOS universal Stockfish asset selection, inspect extracted archives for the native executable, handle a nested tar where present and apply executable permissions. Preserve Windows selection defaults for existing helper callers and explicitly pass the runtime platform at installation. Translate download errors to English.
- `tests/stockfish.test.ts`: add a macOS asset-selection case alongside existing Windows cases.
- `scripts/build-macos-lc0.mjs` (new): clone official Lc0 v0.32.1 and its submodule into `.tools`, configure Meson with BLAS enabled and ISPC disabled, and compile using Ninja through Meson. The cached native binary is reused by packaging.
- `src/server/lc0.ts`: select native `lc0` on macOS, copy the packaged engine into the separate managed directory `engines/Ruru-Lc0-macOS`, and use the tested BLAS backend for checks and engine registrations. Reuse the existing Leela/Maia network download and integrity-check workflow. Preserve existing registered engine IDs and the selected default engine during installation. Limit macOS removal to entries/files in the managed directory. Translate engine errors.
- `src/server/about.ts`: retain version checks while omitting Windows installer and portable-archive assets on macOS; translate updater errors. This does not add automatic macOS update installation.

## Native OCR

- `src/server/books/macos-ocr.swift` (new): native PDFKit rendering, Vision text recognition, word bounding boxes converted to pixel coordinates, grayscale BMP output and line-oriented JSON command/response handling compatible with the original helper protocol.
- `src/server/books/ocr.ts`: dispatch macOS to the compiled helper and preserve the original PowerShell implementation for Windows. Shared process/error handling uses English messages.
- Packaging compiles the helper using Apple command-line tools, embeds it beside the TypeScript OCR adapter and sets executable permissions. Module caches are directed to a temporary directory.
- Recognizer language requests are filtered against Vision's supported language list; a requested language does not guarantee that macOS supports it.
- Compilation, protocol startup and embedding were tested. Real-page OCR quality, rotation, word alignment and all cancellation/error paths still need validation.

## English runtime messages

Hard-coded Greek errors, progress messages and selected labels were translated into English across these areas:

- API validation, library operations, training, opponent preparation, downloads and updates.
- Engine startup/protocol errors, sound uploads and HTTP errors.
- Database import, indexing, conversion, position indexes and worker progress.
- ChessBase/Scid format errors and archive failures.
- Tactics jobs, sources, collections, services, import/export and zstd errors.
- PDF import, OCR readers, diagram/image processing and SVG parsing errors.

Existing bilingual English/Greek UI content, Greek lesson data, historical directory names and language-matching rules are retained. Remaining diagnostic and special-case texts are explicitly listed as open work; the port does not claim a completed localization audit.

Tests that asserted translated Greek errors now assert their English equivalents. No chess behavior was intentionally changed by these message translations.

## Cleanup and Windows preservation

- `.gitignore`: ignore `.DS_Store` and `/fork-preparation/`; existing exclusions for `.tools`, build outputs and dependencies remain.
- Delete the temporary, one-time `scripts/translate-runtime.mjs` migration helper after applying its translations; it is not needed to build or run the app.
- Move generated Node/Lc0/OCR caches and the isolated Maia test network out of the checkout for recovery. These are reproducible build/test artifacts and are not fork sources.
- Prepare a clean source snapshot, full patch and source archive under ignored `fork-preparation/`. Dependencies, build outputs, caches and Git history are excluded from that source archive. Existing local app/DMG outputs are retained outside the snapshot.
- Preserve Windows launchers, Inno Setup definitions, PowerShell OCR, scan-pack tooling and GitHub Actions release workflow. Shared source modules include the platform branches and message changes documented above.
- Verify these files byte-for-byte against the base: `Ruru.cmd`, `Ruru.vbs`, `Ruru.ico`, `installer/Ruru.iss`, `installer/Greek.isl`, `scripts/make-release.mjs`, `scripts/make-scan-pack.mjs`, `scripts/make-shortcut.ps1`, `scripts/open-dev.vbs`, `src/server/books/ocr.ps1`, `.github/workflows/release.yml`.

## Documentation language

New port documentation and comments are English. A repository search found no German prose documentation; the comment containing the German source term in `src/server/tactics/sources.ts` was rewritten in English. German book-recognition expressions and names/encoding samples in tests are functional data and remain unchanged. Existing Greek upstream comments are outside the request to translate German documentation.

## Validation and outstanding work

- TypeScript check passed.
- 88 test files passed: 689 tests passed, 4 skipped.
- Earlier local server smoke checks passed; the smoke engine case was skipped without an engine in its temporary profile.
- Packaged Electron started the bundled Node server and served the UI/version endpoint.
- Isolated native Lc0 with Maia 1500 returned `e2e4` through the application's UCI adapter.
- App ad-hoc signature and DMG integrity checks passed.
- Native dialogs and real scanned-page OCR still need manual end-to-end validation. External services, all engine networks and platform fallback paths need further macOS testing. Signing/notarization, Intel/universal releases, macOS CI, automatic updates and final localization/licensing audits remain open; see the feature matrix in `README_macOS.md`.

## Complete source-file inventory

### Follow-up: database read path and SQLite index builds

- `src/server/formats/cbh.ts`: use immutable 64 KiB read-ahead windows for large files and limit whole-file loading to 8 MiB instead of 256 MiB. Close entity-file descriptors explicitly, including invalid headers, and handle short reads without returning uninitialized bytes.
- `src/server/db/indexWorker.ts`: give the separate SQLite index connection a 64 MiB cache and the same synchronous=NORMAL WAL policy as the application writer; close the connection on failure. Keep temporary sorting on disk and retain the existing database format.
- `scripts/benchmark-db.mjs` (new): repeatable, isolated SQLite insertion/index benchmark with row-count and quick_check validation. Example: `node scripts/benchmark-db.mjs --games=120000`; compare `--tuned-indexes` on the same machine. Temporary databases are removed afterward.
- Measurements on 20000 actual Megabase records: read calls decreased from 60005 to 2929, process RSS from 320131368 to 82530456 bytes, and total measured time from 554 to 510 ms. SHA-256 over metadata, moves and comments was identical. This warm/local-file read test does not establish full-import speed.
- Synthetic SQLite benchmark (three runs, 120000 rows each): median index/ANALYZE time decreased from 148 to 127 ms. Increasing the existing insert chunk from 64 to 256 rows produced no useful improvement and was reverted.
- `tests/cbhReadAhead.test.ts` (new): validate large-file reads across read-ahead boundaries, random seeks and repeated close calls.

### Follow-up: large CBV imports

- `src/server/library.ts`: return an import job immediately instead of synchronously extracting CBV files on the server thread.
- `src/server/db/importer.ts`: route CBV through the shared import dispatcher for both new and existing databases; run extraction in a worker, forward progress, support cancellation, await writer termination and clean temporary files.
- `src/server/formats/cbvWorker.ts` (new): extract only the selected database and forward throttled extraction progress.
- `src/server/formats/cbv.ts`: select the CBH and its required/optional reader companions (or PGN fallback), skip multimedia and unused index files, and stream compressed blocks to disk retaining only the 4098-byte LZ history between blocks.
- `tests/cbv.test.ts`: exercise selective extraction, cross-block LZ references, worker-based imports into an existing database, progress and cancellation. TypeScript and 694 tests passed, with 4 skipped.
- The inspected Mega Database 2025 archive contains 3871 entries. Selective extraction needs only seven files: 1,333,831,888 compressed bytes and 2,017,635,711 output bytes, rather than all 3,607,876,417 output bytes. A complete eleven-million-game SQLite import is not part of this diagnostic validation.
- Real-file verification: selective worker extraction completed in about 245 seconds from the SD card while the parent event loop remained responsive (2426 timer ticks at a requested 100 ms interval). SHA-256 hashes of all seven extracted files matched the earlier full-extraction baseline. This is not a controlled total-import speed benchmark.

### Follow-up: Stockfish sf_19 installation

- `src/server/downloads.ts`: accept the official `stockfish-macos-universal.tar.gz` asset; extract tar/tar.gz packages with macOS tar and select only the executable rather than an intermediate archive. Preserve Windows ZIP extraction and executable selection.
- `tests/stockfish.test.ts`: add the real sf_19 asset name and a compressed-archive extraction regression test, including permissions and license-file preservation.
- Validation: TypeScript and 692 tests passed (4 skipped). The actual official sf_19 macOS archive was downloaded into a temporary directory, extracted by the installer helper and started through the UCI adapter. It reported Stockfish 19 and returned `d2d4`.
- `scripts/make-macos-release.mjs`: support a validated `--output=macos-...` directory to build fixes separately from a running application.

### Follow-up: database dialogs and bot configuration

- `src/web/App.tsx`: hide the toolbar Settings button while the active view is already Settings. The settings tab icon remains as the view identifier; other views retain the Settings shortcut.

- `src/server/nativeDialog.ts` (new): correlated Electron IPC requests for native file dialogs, with response validation and disconnect/error cleanup.
- `electron/main.cjs`: handle dialog requests and open Electron native panels attached to the focused application window; return selected paths or cancellation to the requesting server.
- `src/server/api.ts`: prefer Electron-owned panels on macOS; retain the standalone JXA fallback and Windows dialog implementation.
- `src/web/windows/BotsWindow.tsx`: refresh the selected engine when settings/engines arrive after the lobby has mounted, and reset capability loading when the engine changes.
- `tests/nativeDialog.test.ts` (new): exercise actual child-process IPC, ignore unrelated replies and preserve Unicode/space-containing file paths.
- `scripts/make-macos-release.mjs`: add `--test-build` to build into `release/macos-test` without replacing a running release app.
- Recorded follow-up validation: TypeScript check passed; 89 test files passed, with 690 tests passed and 4 skipped. A separate DMG was built. The previous bot interaction was blocked by the first-run tutorial; after dismissing it, custom controls responded. Starting a game also requires a registered engine.

The following list records every modified or added port file relative to the base commit. Build caches and generated archives are not source changes.

- `.gitignore`
- `README.md`
- `README_macOS.md`
- `README_macOS_changes.md`
- `electron/main.cjs`
- `package.json`
- `scripts/build-macos-lc0.mjs`
- `scripts/make-macos-release.mjs`
- `src/server/about.ts`
- `src/server/analysis.ts`
- `src/server/api.ts`
- `src/server/books/import.ts`
- `src/server/books/macos-ocr.swift`
- `src/server/books/ocr.ts`
- `src/server/books/pieces.ts`
- `src/server/books/ppocr-worker.ts`
- `src/server/books/ppocr.ts`
- `src/server/books/scanpack.ts`
- `src/server/books/vision.ts`
- `src/server/books/vlm.ts`
- `src/server/db/importer.ts`
- `src/server/db/indexWorker.ts`
- `src/server/db/posindex.ts`
- `src/server/db/store.ts`
- `src/server/downloads.ts`
- `src/server/engine.ts`
- `src/server/formats/cbh.ts`
- `src/server/formats/cbv.ts`
- `src/server/formats/scid.ts`
- `src/server/http.ts`
- `src/server/improve.ts`
- `src/server/lc0.ts`
- `src/server/library.ts`
- `src/server/macos-dialog.cjs`
- `src/server/main.ts`
- `src/server/paths.ts`
- `src/server/prep.ts`
- `src/server/rename.ts`
- `src/server/sounds.ts`
- `src/server/tactics/catalog.ts`
- `src/server/tactics/collections.ts`
- `src/server/tactics/csv.ts`
- `src/server/tactics/index.ts`
- `src/server/tactics/jobs.ts`
- `src/server/tactics/lichess.ts`
- `src/server/tactics/lichessWriter.ts`
- `src/server/tactics/mine.ts`
- `src/server/tactics/service.ts`
- `src/server/tactics/sources.ts`
- `src/server/tactics/zstd.ts`
- `src/server/training.ts`
- `src/server/window.ts`
- `tests/bookupload.test.ts`
- `tests/dbformat.test.ts`
- `tests/scid.test.ts`
- `tests/stockfish.test.ts`
- `tests/tactics/import.test.ts`
- `tests/tactics/zstd.test.ts`
- `tests/tagdict.test.ts`
