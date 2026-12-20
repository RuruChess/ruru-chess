/** Lc0 (Leela και Maia): οι πιθανότητες της Maia από τα στατιστικά του Lc0, οι διαδρομές των βαρών και η επιλογή επιπέδου. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseVerboseStats, validHistory } from '../src/server/analysis.ts';
import { LC0, LEELA_NET, MAIA_LEVELS, MAIA_WEIGHTS, findSystemLc0, isRuruMacLc0Config, lc0DownloadBytes, lc0Rel, mergeLc0Configs, nearestMaia, registerLc0 } from '../src/server/lc0.ts';
import { sampleHuman } from '../src/web/play/bots.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('Lc0', () => {
  it('identifies only managed macOS engines by their executable or weights', () => {
    const root = '/tmp/ruru-test/engines/Ruru-Lc0-macOS';
    const leela = { id: 'leela', name: 'Leela', path: '/opt/homebrew/bin/lc0', options: { WeightsFile: `${root}/nets/leela.pb.gz` }, leela: true };
    const maia = { id: 'maia-1500', name: 'Maia', path: '/opt/homebrew/bin/lc0', options: {}, args: [`--weights=${root}/maia/maia-1500.pb.gz`], human: { elo: 1500 } };
    expect(isRuruMacLc0Config(leela, root)).toBe(true);
    expect(isRuruMacLc0Config(maia, root)).toBe(true);
    expect(isRuruMacLc0Config({ ...leela, options: { WeightsFile: `${root}-other/nets/leela.pb.gz` } }, root)).toBe(false);
    expect(isRuruMacLc0Config({ ...maia, id: 'my-custom-engine' }, root)).toBe(false);
    expect(isRuruMacLc0Config({ ...maia, args: ['--weights=../maia.pb.gz'] }, root)).toBe(false);
  });

  it('updates managed macOS weights without replacing custom engines or changing the default', () => {
    const root = '/tmp/ruru-test/engines/Ruru-Lc0-macOS';
    const managed = { id: 'leela', name: 'Leela', path: '/opt/homebrew/bin/lc0', options: { WeightsFile: `${root}/nets/old.pb.gz` }, leela: true };
    const updated = { ...managed, options: { WeightsFile: `${root}/nets/new.pb.gz` } };
    const custom = { id: 'custom', name: 'Custom', path: '/opt/homebrew/bin/lc0', options: { WeightsFile: '/tmp/my-net.pb.gz' }, leela: true };
    const result = mergeLc0Configs([custom, managed], [updated], 'leela', 'darwin', root);
    expect(result.engines).toEqual([custom, updated]);
    expect(result.defaultEngine).toBe('leela');
    expect(mergeLc0Configs([custom], [{ ...updated, id: 'custom' }], 'custom', 'darwin', root).engines).toEqual([custom]);
  });

  it.skipIf(process.platform !== 'darwin')('removes managed registrations on macOS while preserving custom engines and their files', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-lc0-uninstall-'));
    try {
      const root = path.join(tmp, 'engines', 'Ruru-Lc0-macOS');
      const net = path.join(root, 'nets', 'leela.pb.gz');
      const userNet = path.join(tmp, 'custom.pb.gz');
      fs.mkdirSync(path.dirname(net), { recursive: true }); fs.writeFileSync(net, 'test'); fs.writeFileSync(userNet, 'user');
      const managed = { id: 'leela', name: 'Leela', path: '/opt/homebrew/bin/lc0', options: { WeightsFile: net }, leela: true };
      const custom = { id: 'custom', name: 'Custom', path: '/opt/homebrew/bin/lc0', options: { WeightsFile: userNet }, leela: true };
      const settings = { databasesDir: tmp, engines: [managed, custom], defaultEngine: 'leela' };
      const lib = { settings, saveSettings: (patch: object) => Object.assign(settings, patch) };
      const deletes = new Map<string, () => unknown>();
      const router = { get() {}, post() {}, del: (url: string, handler: () => unknown) => deletes.set(url, handler), broadcast() {} };
      registerLc0(router as never, lib as never, {} as never);
      deletes.get('/api/lc0')!();
      expect(settings.engines).toEqual([custom]);
      expect(settings.defaultEngine).toBe('custom');
      expect(fs.existsSync(root)).toBe(false);
      expect(fs.readFileSync(userNet, 'utf8')).toBe('user');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform !== 'darwin')('retains the managed files if a custom engine still references them', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-lc0-shared-'));
    try {
      const root = path.join(tmp, 'engines', 'Ruru-Lc0-macOS');
      const net = path.join(root, 'nets', 'shared.pb.gz');
      fs.mkdirSync(path.dirname(net), { recursive: true }); fs.writeFileSync(net, 'shared');
      const alias = path.join(tmp, 'user-link.pb.gz'); fs.symlinkSync(net, alias);
      const managed = { id: 'leela', name: 'Leela', path: '/opt/homebrew/bin/lc0', options: { WeightsFile: net }, leela: true };
      const custom = { id: 'custom', name: 'Custom', path: '/opt/homebrew/bin/lc0', options: {}, args: ['--weights', alias] };
      const settings = { databasesDir: tmp, engines: [managed, custom], defaultEngine: 'custom' };
      const lib = { settings, saveSettings: (patch: object) => Object.assign(settings, patch) };
      const deletes = new Map<string, () => unknown>();
      const router = { get() {}, post() {}, del: (url: string, handler: () => unknown) => deletes.set(url, handler), broadcast() {} };
      registerLc0(router as never, lib as never, {} as never);
      deletes.get('/api/lc0')!();
      expect(settings.engines).toEqual([custom]);
      expect(settings.defaultEngine).toBe('custom');
      expect(fs.readFileSync(net, 'utf8')).toBe('shared');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  it('οι γραμμές VerboseMoveStats γίνονται κινήσεις με πιθανότητες, η πιο πιθανή πρώτη', () => {
    const lines = [
      'd2d4  (293 ) N:       0 (+ 0) (P: 31.20%) (WL:  -.-----) (D: -.---) (M:  -.-) (Q: -0.01000) (U: 0.38291) (S: 0.37291) (V:  -.----)',
      'e2e4  (322 ) N:       0 (+ 0) (P: 40.05%) (WL:  -.-----) (D: -.---) (M:  -.-) (Q: -0.01000) (U: 0.49152) (S: 0.48152) (V:  -.----)',
      'g1f3  (159 ) N:       0 (+ 0) (P:  9.10%) (WL:  -.-----) (D: -.---) (M:  -.-) (Q: -0.01000) (U: 0.11169) (S: 0.10169) (V:  -.----)',
      'node  ( 20 ) N:       1 (+ 0) (P: 100.0%) (WL:  0.00000) (D: 1.000) (M:  0.0) (Q:  0.00000) (V:  0.0000)',
    ];
    const m = parseVerboseStats(lines, START);
    expect(m.map((x) => x.san)).toEqual(['e4', 'd4', 'Nf3']);
    expect(m[0].p).toBeCloseTo(0.4005, 4);
    expect(sampleHuman(m, () => 0)).toBe('e2e4');
  });

  it('Windows: τα βάρη ως σχετική διαδρομή από τον φάκελο του lc0.exe (χωρίς ελληνικά)', () => {
    expect(lc0Rel('C:/Δοκιμή/engines/Lc0/v0.32.1/lc0.exe', 'C:/Δοκιμή/engines/Lc0/maia/maia-1500.pb.gz', 'win32')).toBe('../maia/maia-1500.pb.gz');
  });

  it('Linux / macOS: τα βάρη με απόλυτη διαδρομή (το lc0 είναι του συστήματος)', () => {
    const w = '/home/user/Documents/Ruru/engines/Lc0/maia/maia-1500.pb.gz';
    expect(lc0Rel('/opt/homebrew/bin/lc0', w, 'darwin')).toBe(w);
    expect(lc0Rel('/usr/bin/lc0', w, 'linux')).toBe(w);
  });

  it('μέγεθος λήψης: στα Windows και το Lc0, αλλού μόνο δίκτυο + Maia', () => {
    const nets = LEELA_NET.bytes + MAIA_LEVELS.reduce((a, l) => a + MAIA_WEIGHTS[l].bytes, 0);
    expect(lc0DownloadBytes('win32')).toBe(LC0.bytes + nets);
    expect(lc0DownloadBytes('linux')).toBe(nets);
    expect(lc0DownloadBytes('darwin')).toBe(nets);
    expect(nets).toBeGreaterThan(45_000_000);
    expect(nets).toBeLessThan(55_000_000);
  });

  it('η Maia με το πιο κοντινό Elo, και τα καρφωμένα αρχεία', () => {
    const e = (elo: number) => ({ id: `maia-${elo}`, name: `Maia ${elo}`, path: 'x', options: {}, human: { elo } });
    expect(nearestMaia([e(1100), e(1500), e(1900)], 1620)?.id).toBe('maia-1500');
    expect(nearestMaia([{ id: 'sf', name: 'SF', path: 'x', options: {} }], 1500)).toBeNull();
    expect(MAIA_LEVELS.every((l) => MAIA_WEIGHTS[l].bytes > 1_000_000 && /^[0-9a-f]{40}$/.test(MAIA_WEIGHTS[l].gitSha1))).toBe(true);
    expect(LC0.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(LEELA_NET.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('η παρτίδα για τη μηχανή μόνο όταν καταλήγει στη θέση που ζητήθηκε', () => {
    const after = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2';
    expect(validHistory(START, ['e2e4', 'e7e5'], after)).toEqual({ startFen: START, moves: ['e2e4', 'e7e5'] });
    expect(validHistory(START, ['e2e4', 'e7e6'], after)).toBeUndefined();
    expect(validHistory(START, ['e2e5'], after)).toBeUndefined();
    expect(validHistory(START, [], START)).toBeUndefined();
  });
});

describe('το lc0 του συστήματος (Linux / macOS)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-lc0-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = (name: string, kind: 'file' | 'dir' | 'noexec' = 'file') => {
    const d = path.join(dir, name);
    fs.mkdirSync(d, { recursive: true });
    const p = path.join(d, 'lc0');
    if (kind === 'dir') fs.mkdirSync(p);
    else fs.writeFileSync(p, '#!/bin/sh\n', { mode: kind === 'noexec' ? 0o644 : 0o755 });
    return d;
  };

  it('στα Windows δεν ψάχνει (το Lc0 κατεβαίνει από το GitHub)', () => {
    expect(findSystemLc0('win32', [bin('win')])).toBeNull();
  });

  it('βρίσκει το lc0 στους φακέλους που δίνονται πρώτα, και προσπερνά φάκελο με το ίδιο όνομα', () => {
    const a = bin('a-dir', 'dir');
    const b = bin('b');
    expect(findSystemLc0('linux', [a, b])).toBe(path.join(b, 'lc0'));
    expect(findSystemLc0('darwin', [b])).toBe(path.join(b, 'lc0'));
  });

  it.runIf(process.platform !== 'win32')('προσπερνά αρχείο χωρίς δικαίωμα εκτέλεσης', () => {
    const n = bin('noexec', 'noexec');
    expect(findSystemLc0('linux', [n])).not.toBe(path.join(n, 'lc0'));
  });

  it.runIf(process.platform !== 'win32')('ακολουθεί συνδέσμους (Homebrew: /opt/homebrew/bin/lc0 → Cellar)', () => {
    const cellar = bin('cellar');
    const link = path.join(dir, 'brew-bin');
    fs.mkdirSync(link);
    fs.symlinkSync(path.join(cellar, 'lc0'), path.join(link, 'lc0'));
    expect(findSystemLc0('darwin', [link])).toBe(path.join(link, 'lc0'));
  });
});
