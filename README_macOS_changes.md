# macOS compatibility changes

Base: upstream `RuruChess/ruru-chess` 3.2.1,
`5f5a0467f79c77fcca22751ee014caf05eff8ea7`.

## Scope correction requested by upstream (2026-11-30)

The draft PR branch `codex/macos-port` is limited to macOS compatibility.
`compatibility/macos-only` is the local preparation branch for that change.
The full previous development state is preserved separately, locally and on GitHub,
on [`development/macos-extended`](https://github.com/roleise/ruru-chess/tree/development/macos-extended).
Further feature development belongs on that branch.

The compatibility branch removes the HCE reader and all its integration, CBH
read-ahead changes, CBV worker/streaming extraction, importer changes, SQLite tuning,
benchmarks, feature-specific tests and documentation. Millennium integration and
general bot/settings UI fixes are also outside this PR. Existing format readers,
importers, database code and the web UI are restored to the upstream base.

Original shared Greek server messages, progress text, filters, labels and their
associated test expectations are restored. No global English replacement or new
server i18n system is included. New platform-only helper diagnostics are English.
The correction is published as a follow-up commit; earlier PR commits remain in
history, but the PR's aggregate diff contains only the compatibility changes below.

## Retained changes

- **Packaging:** `package.json`, `scripts/make-macos-release.mjs` and
  `scripts/build-macos-lc0.mjs` add `.app`/DMG packaging with official standalone
  Node 24.22.1, Electron, native OCR and Lc0 v0.32.1, icon creation, execute
  permissions, ad-hoc signing and SHA-256 output. Build/download caches stay ignored.
- **Launcher:** `electron/main.cjs` selects the macOS icon and Node executable,
  handles macOS native-dialog IPC, and guards Windows installer execution.
  Existing startup messages remain Greek.
- **Dialogs/Finder:** `src/server/api.ts`, `src/server/nativeDialog.ts` and
  `src/server/macos-dialog.cjs` add Electron-owned panels, correlated IPC cleanup,
  a standalone JXA/AppKit fallback and Finder reveal/open. Windows dialog code,
  filters and the original supported database formats are preserved.
- **Paths/links:** `src/server/rename.ts` adds macOS Application Support;
  `src/server/window.ts` adds macOS `open`. Windows behavior remains.
- **Stockfish:** `src/server/downloads.ts` selects universal macOS assets, expands
  tar/tar.gz packages and enables the native executable. Windows asset ordering,
  executable selection and Greek errors are retained. Tests cover macOS asset
  selection, archive extraction, permissions and retained Windows selection.
- **Lc0:** `src/server/lc0.ts` uses the packaged native executable and BLAS on
  macOS, isolates managed files under `engines/Ruru-Lc0-macOS`, and preserves
  unrelated engine registrations/defaults. Windows paths and installer behavior
  remain as upstream. Shared Greek diagnostics remain unchanged.
- **OCR:** `src/server/books/macos-ocr.swift` implements PDFKit rendering, Vision
  OCR, word boxes and BMP output over the existing protocol. `books/ocr.ts`
  selects that helper on macOS and preserves Windows PowerShell and error texts.
- **Update safety:** `src/server/about.ts` omits Windows install assets on macOS
  while retaining shared messages and version checks.
- **Documentation/cleanup:** the main README links the experimental port and
  separate development branch. These macOS READMEs describe only this PR.
  `.gitignore` excludes `.DS_Store` and local fork-preparation artifacts.

## Validation

Checks run on the reduced branch:

- `npm run typecheck`: passed.
- `npm test`: 89 files passed; 692 tests passed and 4 skipped.
- `npm run build`: passed.
- `git diff --check`: passed.
- Source audit: all existing Greek prose spans in modified source files retained.
- Database/importer/format/core/web code and Windows-specific components compared
  byte for byte with the upstream base: identical.

A new DMG was not built for this branch separation; existing release artifacts
remain the earlier extended development builds.
Historical extended-branch test totals and benchmarks do not apply to this branch.
Hardware, external-service, signing/notarization and full manual desktop acceptance
remain open; see [README_macOS.md](README_macOS.md).

## Complete PR file inventory

- `.gitignore`
- `README.md`
- `README_macOS.md`
- `README_macOS_changes.md`
- `electron/main.cjs`
- `package.json`
- `scripts/build-macos-lc0.mjs`
- `scripts/make-macos-release.mjs`
- `src/server/about.ts`
- `src/server/api.ts`
- `src/server/books/macos-ocr.swift`
- `src/server/books/ocr.ts`
- `src/server/downloads.ts`
- `src/server/lc0.ts`
- `src/server/macos-dialog.cjs`
- `src/server/nativeDialog.ts`
- `src/server/rename.ts`
- `src/server/window.ts`
- `tests/nativeDialog.test.ts`
- `tests/stockfish.test.ts`
