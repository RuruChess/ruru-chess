import { describe, expect, it } from 'vitest';
import { stockfishAssets } from '../src/server/downloads.ts';
import { unpackStockfish } from '../src/server/downloads.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

describe('επιλογή αρχείου Stockfish για Windows', () => {
  it('προτιμά την «universal» (Stockfish 18+)', () => {
    const names = ['stockfish-windows-arm64-universal.zip', 'stockfish-windows-x86-64-universal.zip', 'stockfish-ubuntu-x86-64-avx2.tar'];
    expect(stockfishAssets(names, 'x64')).toEqual(['stockfish-windows-x86-64-universal.zip']);
    expect(stockfishAssets(names, 'arm64')[0]).toBe('stockfish-windows-arm64-universal.zip');
  });

  it('παλαιότερες εκδόσεις: AVX2, μετά SSE4.1, μετά η απλή', () => {
    const names = ['stockfish-windows-x86-64.zip', 'stockfish-windows-x86-64-sse41-popcnt.zip', 'stockfish-windows-x86-64-avx2.zip', 'stockfish-windows-x86-64-bmi2.zip'];
    expect(stockfishAssets(names, 'x64')).toEqual(['stockfish-windows-x86-64-avx2.zip', 'stockfish-windows-x86-64-sse41-popcnt.zip', 'stockfish-windows-x86-64.zip']);
  });

  it('επιλέγει το καθολικό macOS πακέτο', () => {
    const names = ['stockfish-macos-universal.tar', 'stockfish-windows-x86-64-universal.zip'];
    expect(stockfishAssets(names, 'arm64', 'darwin')).toEqual(['stockfish-macos-universal.tar']);
  });

  it('selects the real sf_19 macOS tar.gz asset without selecting other platforms', () => {
    const names = ['stockfish-linux-arm64-universal.tar.gz', 'stockfish-macos-universal.tar.gz', 'stockfish-windows-arm64-universal.zip'];
    expect(stockfishAssets(names, 'arm64', 'darwin')).toEqual(['stockfish-macos-universal.tar.gz']);
    expect(stockfishAssets(names, 'x64', 'darwin')).toEqual(['stockfish-macos-universal.tar.gz']);
  });

  it.skipIf(process.platform !== 'darwin')('extracts compressed macOS archives and gives the binary executable permissions', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-stockfish-'));
    try {
      const source = path.join(root, 'source', 'stockfish');
      fs.mkdirSync(source, { recursive: true });
      fs.writeFileSync(path.join(source, 'stockfish-macos-universal'), 'fixture binary', { mode: 0o644 });
      fs.writeFileSync(path.join(source, 'stockfish-source.tar'), 'not an executable');
      fs.writeFileSync(path.join(source, 'Copying.txt'), 'license fixture');
      const archive = path.join(root, 'stockfish-macos-universal.tar.gz');
      execFileSync('/usr/bin/tar', ['-czf', archive, '-C', path.dirname(source), 'stockfish']);
      const binary = unpackStockfish(archive, path.join(root, 'unpacked'), 'darwin');
      expect(path.basename(binary)).toBe('stockfish-macos-universal');
      expect(fs.readFileSync(binary, 'utf8')).toBe('fixture binary');
      expect(fs.statSync(binary).mode & 0o111).toBe(0o111);
      expect(fs.existsSync(path.join(path.dirname(binary), 'Copying.txt'))).toBe(true);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
