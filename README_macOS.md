# Ruru Chess for macOS

This experimental compatibility port targets Ruru Chess 3.3.0 on Apple Silicon
(arm64). The upstream base is `865e648878d4895c008d2d8a40e53bfd0f0734c0`.
Windows launchers, installer definitions, PowerShell OCR and release tooling remain.

## Branch scope

The upstream draft PR uses `codex/macos-port`. The local preparation branch
`compatibility/macos-only` contains the same compatibility changes.
Existing shared Greek messages, Windows file filters and database/importer behavior
are retained. This port does not introduce server i18n or replace Greek with English.
New macOS-only helpers currently have English diagnostics.

HCE import, CBH/CBV/importer rewrites, SQLite tuning, Millennium ChessLink and
general UI fixes are maintained independently in a private development repository.
They are not part of this branch or the upstream macOS PR.

## Build and run

Build on macOS with Node.js matching `package.json` (at least 24.11), npm,
Apple command-line tools including Swift, Meson and Ninja available on PATH:

```sh
npm ci
npm run build:mac
```

If npm did not download Electron, run `node node_modules/electron/install.js`.
Packaging downloads official Node.js 24.22.1 and Lc0 v0.32.1 sources and dependencies
on the first build; later builds can reuse `.tools`. No system Lc0 installation is
modified. Use `npm run build:mac -- --output=macos-review` to keep review artifacts
separate from an existing build.

Outputs under `release/macos` are `Ruru Chess.app`,
`Ruru-Chess-3.3.0-arm64.dmg` and `SHA256SUMS.txt`. Node, Electron, Swift OCR and
Lc0 are bundled. Engine networks and personal databases are not bundled.
The app is ad-hoc signed; Developer ID signing and notarization remain open.

For development, use `npm run dev`. For a production web build and local server,
use `npm run build` followed by `npm start`. The server defaults to
`http://127.0.0.1:4747`, and Vite development uses port 5317. A fresh standalone
server checkout does not contain the OCR executable; packaging compiles it.
After a local build, source checkouts can reuse `.tools/macos-ocr-<arch>`.

## Feature status

| Area | Compatibility work and limits |
| --- | --- |
| Desktop packaging | Electron `.app`/DMG with bundled native Node, icon, runtime permissions, ad-hoc signing and SHA-256 checksums. Apple Silicon is the tested target. |
| Native dialogs | Electron-owned open/save panels with correlated IPC; JXA/AppKit fallback for a standalone server. Existing database, export, UCI engine and Polyglot routes are supported. |
| Finder and paths | Finder open/reveal, macOS external-link launching, and Application Support path for optional application data. |
| Stockfish | Select the official macOS universal tar/tar.gz/zip asset, unpack it, find the native executable and apply execute permissions. Windows asset ordering and error texts are retained. |
| Lc0 / Leela / Maia | Bundle native Lc0 v0.32.1 with BLAS and reuse the existing network installers. macOS-managed files use `engines/Ruru-Lc0-macOS`; external engine registrations and the selected default are preserved. Existing Windows installer behavior is retained. |
| Scanned PDF OCR | Native Swift PDFKit/Vision/AppKit helper using the existing JSON protocol. Word boundaries and chess punctuation are retained, short scans carry OCR provenance, and preceding solution text is preserved at diagram boundaries. Windows PowerShell OCR remains unchanged. Broad recognition quality, rotation, coordinates and cancellation still need acceptance testing. |
| Diagram recognition | Offline Chess Diagram Net classifies piece positions in scanned PDF diagrams. It is bundled for macOS; explicitly installed recognizers retain priority and Windows continues using its optional scan pack. One page with six hatched diagrams matched manual placements at 1600 px and 2400 px; this is a single-page result, not a general accuracy guarantee. |
| Updates | Retain version notification while omitting Windows installer assets on macOS. Automatic macOS update installation is not implemented. |
| Database formats and imports | Original PGN, CBH, CBV and Scid implementations retained byte for byte, including their existing limitations. No HCE support or import/database optimization in this PR. |
| Other original features | Existing analysis, search, preparation, training, bots, books, online services and bilingual web UI remain. Shared tests do not establish complete macOS desktop or external-service acceptance. |
| Messages | Original shared Greek messages and Windows filters are retained. Proper server i18n is deferred to upstream. |

## Validation and remaining work

The current public branch passes TypeScript, 97 test files (786 passed, 4 skipped),
the production web build, and compilation of the native Swift OCR helper.
The earlier diagram-model addendum passed a separate
macOS package build, bundled-recognizer loading, app signature and DMG checksum
checks; these package checks predate the latest OCR update. See
[README_macOS_changes.md](README_macOS_changes.md) for results and the file inventory.

The public 3.3.0 app/DMG passes signature and checksum verification. Packaged
native PDF rendering/OCR, word boxes, text/clips and offline PDF assets pass with
synthetic test data. The isolated server smoke test also passes.
Earlier local port checks verified an isolated Lc0/Maia 1500 UCI move and the
official Stockfish 19 macOS archive through the UCI adapter. These historical engine
checks are not a complete manual acceptance test of this reduced branch.

Still open: native dialog acceptance, broad scanned PDF accuracy across books, all Leela/Maia network
installations, online and multi-user services, camera/microphone permissions,
Developer ID signing/notarization, Intel/universal releases, macOS CI and packaged
licensing/corresponding-source review. The optional Windows PP-OCR/ONNX text-recognition pack has no macOS equivalent;
macOS diagram classification is provided by the bundled Chess Diagram Net model.
