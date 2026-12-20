import { describe, expect, it } from 'vitest';
import { newer, releaseFiles, supportsAutomaticInstaller } from '../src/server/about.ts';

const REL = 'https://github.com/RuruChess/ruru-chess/releases/download/';
const SHA = 'a'.repeat(64);
const asset = (name: string, extra: Record<string, unknown> = {}) => ({ name, size: 1000, digest: `sha256:${SHA}`, browser_download_url: `${REL}v9.9.9/${name}`, ...extra });
const url = (name: string) => `${REL}v9.9.9/${name}`;
/** όλα τα αρχεία μιας έκδοσης, για όλες τις πλατφόρμες */
const ALL = [
  'SHA256SUMS.txt',
  'Ruru-Chess-Setup.exe',
  'Ruru-Chess-Portable.zip',
  'Ruru-Chess-macOS-arm64.dmg',
  'Ruru-Chess-macOS-x64.dmg',
  'Ruru-Chess-Linux-x64.AppImage',
  'Ruru-Chess-Linux-arm64.AppImage',
].map((n) => asset(n));

describe('ενημέρωση με ένα κουμπί: αρχεία της έκδοσης (Windows)', () => {
  it('advertises automatic installation only for installed Windows builds', () => {
    expect(supportsAutomaticInstaller('win32', true)).toBe(true);
    expect(supportsAutomaticInstaller('win32', false)).toBe(false);
    expect(supportsAutomaticInstaller('darwin', true)).toBe(false);
    expect(supportsAutomaticInstaller('linux', true)).toBe(false);
  });
  it('βρίσκει τον εγκαταστάτη (μέγεθος + SHA-256) και το zip της φορητής', () => {
    const f = releaseFiles([asset('SHA256SUMS.txt'), asset('Ruru-Chess-Setup.exe'), asset('Ruru-Chess-Portable.zip')], REL, '9.9.9', 'win32', 'x64');
    expect(f.setup).toEqual({ url: url('Ruru-Chess-Setup.exe'), bytes: 1000, sha256: SHA });
    expect(f.portable).toBe(url('Ruru-Chess-Portable.zip'));
  });

  it('χωρίς SHA-256 ή μέγεθος: όχι ενημέρωση με ένα κουμπί (μένει η σελίδα της έκδοσης)', () => {
    expect(releaseFiles([asset('Ruru-Chess-Setup.exe', { digest: null })], REL, '9.9.9', 'win32', 'x64').setup).toBeNull();
    expect(releaseFiles([asset('Ruru-Chess-Setup.exe', { digest: 'md5:abc' })], REL, '9.9.9', 'win32', 'x64').setup).toBeNull();
    expect(releaseFiles([asset('Ruru-Chess-Setup.exe', { size: 0 })], REL, '9.9.9', 'win32', 'x64').setup).toBeNull();
  });

  it('ετικέτα που δεν είναι vX.Y.Z (π.χ. beta): όχι ενημέρωση με ένα κουμπί, το zip της φορητής μένει', () => {
    const files = [asset('Ruru-Chess-Setup.exe'), asset('Ruru-Chess-Portable.zip')];
    expect(releaseFiles(files, REL, '3.3.0-beta', 'win32', 'x64').setup).toBeNull();
    expect(releaseFiles(files, REL, '3.3.0-beta', 'win32', 'x64').portable).toBe(url('Ruru-Chess-Portable.zip'));
    expect(releaseFiles(files, REL, null, 'win32', 'x64').setup).toBeNull();
  });

  it('δέχεται μόνο αρχεία από τις εκδόσεις του repo', () => {
    const f = releaseFiles(
      [
        asset('Ruru-Chess-Setup.exe', { browser_download_url: 'https://example.com/Ruru-Chess-Setup.exe' }),
        asset('Ruru-Chess-Portable.zip', { browser_download_url: 'https://github.com/other/repo/releases/download/v1/Ruru-Chess-Portable.zip' }),
      ],
      REL,
      '9.9.9',
      'win32',
      'x64',
    );
    expect(f).toEqual({ setup: null, portable: null });
    expect(releaseFiles(undefined, REL, '9.9.9')).toEqual({ setup: null, portable: null });
  });

  it('η 3.2.1 είναι νεότερη από την 3.2.0 και την 3.1.0', () => {
    expect(newer('3.2.1', '3.2.0')).toBe(true);
    expect(newer('3.2.1', '3.1.0')).toBe(true);
    expect(newer('3.2.0', '3.2.1')).toBe(false);
  });
});

describe('ενημέρωση ανά πλατφόρμα: το σωστό πακέτο, ποτέ το zip των Windows εκτός Windows', () => {
  it.each([
    ['win32', 'x64', 'Ruru-Chess-Portable.zip'],
    ['win32', 'arm64', 'Ruru-Chess-Portable.zip'],
    ['darwin', 'arm64', 'Ruru-Chess-macOS-arm64.dmg'],
    ['darwin', 'x64', 'Ruru-Chess-macOS-x64.dmg'],
    ['linux', 'x64', 'Ruru-Chess-Linux-x64.AppImage'],
    ['linux', 'arm64', 'Ruru-Chess-Linux-arm64.AppImage'],
  ])('%s-%s → %s', (platform, arch, name) => {
    const f = releaseFiles(ALL, REL, '9.9.9', platform, arch);
    expect(f.portable).toBe(url(name));
    // ο εγκαταστάτης (με ένα κουμπί) μόνο στα Windows
    expect(f.setup === null).toBe(platform !== 'win32');
  });

  it('macOS / Linux χωρίς το δικό τους πακέτο στην έκδοση: κανένα αρχείο (μένει η σελίδα της έκδοσης)', () => {
    const winOnly = [asset('Ruru-Chess-Setup.exe'), asset('Ruru-Chess-Portable.zip')];
    expect(releaseFiles(winOnly, REL, '9.9.9', 'darwin', 'arm64')).toEqual({ setup: null, portable: null });
    expect(releaseFiles(winOnly, REL, '9.9.9', 'linux', 'x64')).toEqual({ setup: null, portable: null });
  });

  it('αρχιτεκτονική ή λειτουργικό χωρίς πακέτο: κανένα αρχείο', () => {
    expect(releaseFiles(ALL, REL, '9.9.9', 'linux', 'ia32').portable).toBeNull();
    expect(releaseFiles(ALL, REL, '9.9.9', 'freebsd', 'x64').portable).toBeNull();
  });

  it('χωρίς πλατφόρμα: αυτή που τρέχει (εκτός Windows ποτέ .zip)', () => {
    const p = releaseFiles(ALL, REL, '9.9.9').portable;
    if (process.platform === 'win32') expect(p).toBe(url('Ruru-Chess-Portable.zip'));
    else expect(p ?? '').not.toMatch(/\.zip$/);
  });
});
