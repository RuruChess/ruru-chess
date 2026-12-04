// Build an unsigned, self-contained Ruru Chess .app and DMG on macOS.
// Usage: npm run build:mac
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') throw new Error('The macOS release must be built on macOS.');
const lc0Build = await import('./build-macos-lc0.mjs');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const nodeVersion = '24.22.1';
const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
const electronApp = path.join(electronDist, 'Electron.app');
if (!fs.existsSync(electronApp)) throw new Error('Electron runtime missing; run npm install first.');

const outputName = process.argv.find((arg) => arg.startsWith('--output='))?.slice('--output='.length)
  ?? (process.argv.includes('--test-build') ? 'macos-test' : 'macos');
if (!/^macos(?:-[a-z0-9]+)*$/.test(outputName)) throw new Error('Output must be a macos-prefixed directory name.');
const outDir = path.join(root, 'release', outputName);
const app = path.join(outDir, 'Ruru Chess.app');
const contents = path.join(app, 'Contents');
const resources = path.join(contents, 'Resources');
const appRoot = path.join(resources, 'app');
const dmg = path.join(outDir, `Ruru-Chess-${pkg.version}-${process.arch}.dmg`);
const checksum = path.join(outDir, 'SHA256SUMS.txt');

console.log('Building web application...');
execSync('npm run build', { cwd: root, stdio: 'inherit' });
console.log('Building native macOS OCR helper...');
const ocrHelper = path.join(root, '.tools', `macos-ocr-${process.arch}`);
fs.mkdirSync(path.dirname(ocrHelper), { recursive: true });
execFileSync('xcrun', ['swiftc', '-O', '-module-cache-path', path.join(os.tmpdir(), 'ruru-swift-cache'), '-framework', 'Vision', '-framework', 'PDFKit', '-framework', 'AppKit',
  path.join(root, 'src', 'server', 'books', 'macos-ocr.swift'), '-o', ocrHelper],
  { stdio: 'inherit', env: { ...process.env, SWIFT_MODULE_CACHE_PATH: path.join(os.tmpdir(), 'ruru-swift-cache') } });
fs.rmSync(outDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
fs.mkdirSync(outDir, { recursive: true });
// Keep framework links relative; Node otherwise rewrites them to absolute paths into node_modules.
fs.cpSync(electronApp, app, { recursive: true, verbatimSymlinks: true });

const macos = path.join(contents, 'MacOS');
const electronBinary = path.join(macos, 'Electron');
const ruruBinary = path.join(macos, 'Ruru Chess');
fs.renameSync(electronBinary, ruruBinary);

const copy = (rel) => {
  const source = path.join(root, rel);
  const target = path.join(appRoot, rel);
  if (!fs.existsSync(source)) throw new Error(`Missing: ${rel}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true, verbatimSymlinks: true });
};

for (const rel of [
  'package.json', 'package-lock.json', 'index.html', 'vite.config.ts', 'tsconfig.json',
  'CREDITS.md', 'LICENSE', 'PRIVACY.md', 'TERMS.md', 'Ruru.ico',
  'electron', 'src', 'public', 'dist/web', 'licenses',
]) copy(rel);
fs.copyFileSync(ocrHelper, path.join(appRoot, 'src', 'server', 'books', 'macos-ocr'));
fs.chmodSync(path.join(appRoot, 'src', 'server', 'books', 'macos-ocr'), 0o755);
const engineDir = path.join(appRoot, 'engines', 'lc0');
fs.mkdirSync(engineDir, { recursive: true });
fs.copyFileSync(lc0Build.binary, path.join(engineDir, 'lc0'));
fs.chmodSync(path.join(engineDir, 'lc0'), 0o755);
fs.copyFileSync(path.join(lc0Build.source, 'COPYING'), path.join(engineDir, 'COPYING'));

// Only server-side runtime dependencies are needed; the React application is already bundled by Vite.
for (const dep of ['7zip-bin', 'ts-fsrs', 'pdfjs-dist']) copy(`node_modules/${dep}`);
const sevenZip = path.join(appRoot, 'node_modules', '7zip-bin', 'mac', process.arch, '7za');
fs.chmodSync(sevenZip, 0o755);

// The server executes TypeScript directly. Use the official self-contained Node build (Homebrew's binary links
// against Homebrew libraries and therefore cannot be copied into an app on its own).
const nodeDir = path.join(appRoot, 'node');
fs.mkdirSync(nodeDir, { recursive: true });
const nodeName = `node-v${nodeVersion}-darwin-${process.arch}`;
const nodeCache = path.join(root, '.tools', nodeName);
if (!fs.existsSync(path.join(nodeCache, 'bin', 'node'))) {
  const base = `https://nodejs.org/dist/v${nodeVersion}/`;
  console.log(`Downloading Node ${nodeVersion} for ${process.arch}...`);
  const sumsResponse = await fetch(base + 'SHASUMS256.txt');
  if (!sumsResponse.ok) throw new Error(`Node checksums: HTTP ${sumsResponse.status}`);
  const archiveName = `${nodeName}.tar.gz`;
  const expected = (await sumsResponse.text()).split('\n').find((line) => line.endsWith(`  ${archiveName}`))?.split(/\s+/)[0];
  if (!expected) throw new Error(`No checksum found for ${archiveName}`);
  const response = await fetch(base + archiveName);
  if (!response.ok) throw new Error(`Node download: HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (crypto.createHash('sha256').update(archive).digest('hex') !== expected) throw new Error(`Wrong SHA-256 for ${archiveName}`);
  const tools = path.join(root, '.tools');
  fs.mkdirSync(tools, { recursive: true });
  const archivePath = path.join(tools, archiveName);
  fs.writeFileSync(archivePath, archive);
  execFileSync('tar', ['-xzf', archivePath, '-C', tools]);
  fs.rmSync(archivePath, { force: true });
}
fs.copyFileSync(path.join(nodeCache, 'bin', 'node'), path.join(nodeDir, 'node'));
fs.copyFileSync(path.join(nodeCache, 'LICENSE'), path.join(nodeDir, 'LICENSE'));
fs.chmodSync(path.join(nodeDir, 'node'), 0o755);

fs.writeFileSync(
  path.join(appRoot, 'package.json'),
  JSON.stringify({ ...pkg, main: 'electron/main.cjs' }, null, 2) + '\n',
);

// Generate a proper macOS icon from the repository PNG. The source is 128px, so larger slots are upscaled.
const iconset = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-icon-')) + '.iconset';
fs.mkdirSync(iconset);
for (const [name, size] of [['icon_16x16.png', 16], ['icon_16x16@2x.png', 32], ['icon_32x32.png', 32], ['icon_32x32@2x.png', 64], ['icon_128x128.png', 128], ['icon_128x128@2x.png', 256], ['icon_256x256.png', 256], ['icon_256x256@2x.png', 512], ['icon_512x512.png', 512], ['icon_512x512@2x.png', 1024]]) {
  execFileSync('sips', ['-z', String(size), String(size), path.join(root, 'public', 'icon.png'), '--out', path.join(iconset, name)], { stdio: 'ignore' });
}
const icns = path.join(resources, 'Ruru.icns');
execFileSync('iconutil', ['-c', 'icns', iconset, '-o', icns]);
fs.rmSync(iconset, { recursive: true, force: true });

const plist = path.join(contents, 'Info.plist');
execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleDisplayName Ruru Chess', plist]);
execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleName Ruru Chess', plist]);
execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleExecutable Ruru Chess', plist]);
execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleIdentifier com.ruruchess.ruru', plist]);
execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleShortVersionString ${pkg.version}`, plist]);
execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleVersion ${pkg.version}`, plist]);
execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleIconFile Ruru.icns', plist]);

// Ad-hoc signing makes the nested Electron frameworks internally consistent. Distribution signing can replace it later.
execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
execFileSync('hdiutil', ['create', '-volname', 'Ruru Chess', '-srcfolder', app, '-ov', '-format', 'UDZO', dmg], { stdio: 'inherit' });

const sha = crypto.createHash('sha256').update(fs.readFileSync(dmg)).digest('hex');
fs.writeFileSync(checksum, `${sha}  ${path.basename(dmg)}\n`);
console.log(`Ready: ${path.relative(root, app)}`);
console.log(`Ready: ${path.relative(root, dmg)}`);
