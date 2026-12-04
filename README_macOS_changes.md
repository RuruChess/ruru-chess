# macOS compatibility changes

Base: upstream `RuruChess/ruru-chess` 3.3.0,
`865e648878d4895c008d2d8a40e53bfd0f0734c0`.

## Scope correction requested by upstream (2026-11-30)

The draft PR branch `codex/macos-port` is limited to macOS compatibility.
`compatibility/macos-only` is the local preparation branch for that change.
The full previous development state is preserved locally on
`development/macos-extended` and in a separate private GitHub repository.
Further feature development belongs there. The public extended branch has been removed.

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

## Upstream 3.3.0 integration and diagram-recognition addendum (2026-12-01)

The compatibility branch merges the official upstream 3.3.0 release and its
subsequent documentation updates. PDF study tools, EPUB reading, game merging and
other upstream changes are inherited unchanged. The original 20-file macOS port
diff now includes an additional macOS-only scanned-diagram recognition component.
The model is unmodified, licensed, and bundled only for macOS. Private HCE,
database, importer and Millennium work remains excluded. Original shared Greek
messages remain intact.

## Offline diagram recognition for scanned PDFs

- Bundle the unmodified Chess Diagram Net JavaScript recognizer and model from the official Ruru v3.2.0 scan-pack archive. The archive SHA-256 and per-file hashes are recorded in `src/server/books/vendor/chess-diagram-net/PROVENANCE.json`; the upstream README and AGPL-3.0-or-later license are included.
- `findDiagramNet` first honors `KNIGHTBASE_CDN_DIR` and an existing external installation. With neither present, it uses the bundled recognizer on macOS only. Windows and Linux defaults are unchanged; Windows still uses the optional scan pack.
- Existing PDF and EPUB readers already invoke the recognizer when available, so no additional dependency or network access is needed at runtime. The macOS packaging script copies `src` into the app bundle.
- On the supplied six-diagram hatched scan page, the prior shape classifier had 44 incorrect squares at 1600 px and 25 at 2400 px, with 0/6 exact placements. The bundled model matched all six manually transcribed placements at both resolutions (0 incorrect squares). This is one-page evidence, not a general accuracy claim.

## OCR tokens and diagram association (2026-12-04)

Follow-up reliability fixes:

- Reattach close detached annotation/check/mate signs while preserving spaces between OCR words. A split `1.e4` + `!` retains its annotation.
- Scope OCR repairs to text runs and paragraphs instead of switching on OCR repair for a whole mixed PDF. Native text stays native; paragraphs crossing page boundaries retain each run's origin. Legacy OCR inference is retained for input without explicit origin metadata.
- Add deadlines for OCR startup (30 seconds), OCR requests (180 seconds for cold Vision initialization) and diagram recognition (45 seconds). Terminate hung helpers, restart on the next request, ignore retired-process replies and settle pending/queued work immediately on cancellation.
- Propagate OCR/diagram-reading failures into page-specific import warnings, including pages that yield no words. Synthetic tests cover mixed input, detached signs, timeouts, restart, stale replies, cleanup and cancellation.
- Current validation: all 99 files pass (795 tests passed, 4 skipped), with TypeScript and production web build passing. The local 12-page excerpt still produces 67 moves and 3 warnings. No lesson or tactic changes are included.

- Preserve whitespace-delimited tokens from macOS Vision instead of linguistic words. Move numbers, checks, mates, castling and parenthesized diagram numbers retain their punctuation.
- Preserve explicit OCR word boundaries when padded word boxes almost touch; geometric spacing alone could join complete sentences and move sequences into unreadable text.
- Carry explicit OCR provenance into short excerpts. Conservative repairs for damaged piece-move ranks (`б` as 6, `&` as 8) and two-dot black move numbers remain restricted to scanned text; native text retains its previous behavior.
- Keep solution text immediately above a numbered diagram in the preceding analysis rather than consuming it as a new diagram caption. Uncertain moves remain reported; warnings are not hidden.
- Source checkouts can reuse the native helper produced by `build:mac`; packaged helpers retain priority. Add `scripts/benchmark-book.mjs` for read-only page-range imports and JSON coverage metrics, without copying book prose into reports.
- Four initial synthetic regressions cover close word boxes, OCR provenance/rank repairs, black move numbering and preservation of preceding solutions. The helper compiles with Swift. The reliability follow-up and current validation are described above.
- A local 12-page scanned-PDF excerpt (PDF pages 143–154) processed on this public branch yields 67 moves, 13 diagram placements, 11 diagram numbers and 3 remaining warnings; 5 diagrams are corroborated by the move text. These are excerpt coverage measurements, not a whole-book accuracy claim. The source PDF is not committed.
- No lesson data, tactic collection changes, training UI changes, source PDFs or generated app bundles are included in this update.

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

Checks run on the public 3.3.0 compatibility branch:

- `npm run typecheck`: passed.
- `npm test`: current public branch passes 99 files (795 passed, 4 skipped), including the bundled-model, OCR/diagram-association and helper lifecycle regressions.
- `npm run build`: passed.
- `npm run smoke`: passed (engine check skipped in the isolated empty profile).
- `npm run build:mac -- --output=macos-330-public`: passed.
- App signature verification and DMG SHA-256 verification: passed.
- Packaged Node/native PDF render, OCR word boxes, BMP output, PDF text/clips,
  JPEG decoding and offline PDF assets: passed using synthetic test data.
- `git diff --check`: passed.
- Source audit: all existing Greek prose spans in modified source files retained.
- Database/importer/format/web code and Windows-specific components remain byte
  for byte identical to upstream. Shared book-parser changes are limited to the
  OCR provenance and scanned-notation repairs described above; the recognizer
  lookup also provides the macOS-only bundled fallback.

A separate Apple Silicon 3.3.0 app/DMG is built from this compatibility worktree;
its generated artifacts stay local and are not committed or attached to the PR.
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
- `src/server/books/diagramnet.ts`
- `src/server/books/vendor/chess-diagram-net/LICENSE`
- `src/server/books/vendor/chess-diagram-net/PROVENANCE.json`
- `src/server/books/vendor/chess-diagram-net/README.md`
- `src/server/books/vendor/chess-diagram-net/diagram/arrows.js`
- `src/server/books/vendor/chess-diagram-net/diagram/book-memory.js`
- `src/server/books/vendor/chess-diagram-net/diagram/decode.js`
- `src/server/books/vendor/chess-diagram-net/diagram/features.js`
- `src/server/books/vendor/chess-diagram-net/diagram/find-boards.js`
- `src/server/books/vendor/chess-diagram-net/diagram/image.js`
- `src/server/books/vendor/chess-diagram-net/diagram/locate.js`
- `src/server/books/vendor/chess-diagram-net/diagram/net-weights.js`
- `src/server/books/vendor/chess-diagram-net/diagram/net.js`
- `src/server/books/vendor/chess-diagram-net/diagram/openings.js`
- `src/server/books/vendor/chess-diagram-net/diagram/package.json`
- `src/server/books/vendor/chess-diagram-net/diagram/recognize.js`
- `src/server/books/vendor/chess-diagram-net/diagram/squares.js`
- `src/server/books/vendor/chess-diagram-net/diagram/templates.js`
- `CREDITS.md`
- `scripts/benchmark-book.mjs`
- `src/core/bookparse.ts`
- `src/server/books/diagrams.ts`
- `src/server/books/pdf.ts`
- `tests/bookimages.test.ts`
- `tests/bookocr.test.ts`
- `tests/bookscanlayout.test.ts`
- `tests/ocrProcess.test.ts`
- `tests/diagramnetLifecycle.test.ts`
