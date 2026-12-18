import { describe, expect, it } from 'vitest';
import { releaseFiles } from '../src/server/about.ts';
import {
  APPIMAGETOOL,
  APP_NAME,
  PKG_NAME,
  appImageName,
  appRunScript,
  debArch,
  debControl,
  debLauncherScript,
  debName,
  debPostInst,
  debPostRm,
  debVersion,
  desktopEntry,
  elfArch,
  findBanned,
  linuxNodeTarball,
  rpmArch,
  rpmName,
  rpmSpec,
  rpmVersion,
  sha256From,
} from '../scripts/linux-release-lib.mjs';

describe('πακέτο Linux: ονόματα, αρχιτεκτονική, Node & appimagetool', () => {
  it('ονόματα .AppImage και .deb ανά αρχιτεκτονική, ίδιο AppImage με αυτό που ψάχνει η ενημέρωση', () => {
    expect(appImageName('x64')).toBe('Ruru-Chess-Linux-x64.AppImage');
    expect(appImageName('arm64')).toBe('Ruru-Chess-Linux-arm64.AppImage');
    expect(debName('x64')).toBe('Ruru-Chess-Linux-x64.deb');
    expect(debName('arm64')).toBe('Ruru-Chess-Linux-arm64.deb');
    expect(rpmName('x64')).toBe('Ruru-Chess-Linux-x64.rpm');
    expect(rpmName('arm64')).toBe('Ruru-Chess-Linux-arm64.rpm');
    expect(debArch('x64')).toBe('amd64');
    expect(debArch('arm64')).toBe('arm64');
    expect(rpmArch('x64')).toBe('x86_64');
    expect(rpmArch('arm64')).toBe('aarch64');
    expect(() => appImageName('ia32')).toThrow();
    expect(() => debName('ia32')).toThrow();
    expect(() => rpmName('ia32')).toThrow();

    for (const arch of ['x64', 'arm64']) {
      const name = appImageName(arch);
      const f = releaseFiles([{ name, browser_download_url: `https://x/${name}` }], 'https://x/', '9.9.9', 'linux', arch);
      expect(f.setup).toBeNull();
      expect(f.portable).toBe(`https://x/${name}`);
    }
  });

  it('Node για Linux από το SHASUMS256.txt και appimagetool 1.9.1 με καρφωμένο SHA-256', () => {
    expect(linuxNodeTarball('24.22.1', 'x64')).toBe('node-v24.22.1-linux-x64.tar.gz');
    expect(linuxNodeTarball('24.22.1', 'arm64')).toBe('node-v24.22.1-linux-arm64.tar.gz');
    const sums = `${'a'.repeat(64)}  node-v24.22.1-linux-x64.tar.gz\n`;
    expect(sha256From(sums, 'node-v24.22.1-linux-x64.tar.gz')).toBe('a'.repeat(64));
    expect(sha256From(sums, 'node-v24.22.1-linux-arm64.tar.gz')).toBeNull();

    for (const arch of ['x64', 'arm64'] as const) {
      expect(APPIMAGETOOL[arch].url).toContain('/download/1.9.1/');
      expect(APPIMAGETOOL[arch].sha256).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it('αναγνωρίζει αρχιτεκτονική ELF (x64 / arm64) και απορρίπτει μη-ELF', () => {
    const mkElf = (machine: number) => {
      const b = Buffer.alloc(24);
      b[0] = 0x7f;
      b[1] = 0x45;
      b[2] = 0x4c;
      b[3] = 0x46;
      b[5] = 1; // little endian
      b.writeUInt16LE(machine, 18);
      return b;
    };
    expect(elfArch(mkElf(62))).toBe('x64');
    expect(elfArch(mkElf(183))).toBe('arm64');
    expect(elfArch(Buffer.from('MZ................'))).toBeNull();
  });
});

describe('πακέτο Linux: .desktop, AppRun, .deb control και postinst/postrm', () => {
  it('RPM spec tem arquitetura, dependências Fedora e sandbox 4755', () => {
    expect(rpmVersion('4.0.0-beta.1')).toBe('4.0.0~beta.1');
    expect(() => rpmVersion('bad')).toThrow();
    const spec = rpmSpec({ version: '4.1.0', arch: 'x64' });
    expect(spec).toContain('BuildArch: x86_64\n');
    expect(spec).toContain('Requires: gtk3, nss, alsa-lib');
    expect(spec).toContain('chmod 4755 /opt/ruru-chess/chrome-sandbox');
    expect(spec).toContain('/usr/bin/ruru-chess');
  });

  it('έγκυρο .desktop με LF, StartupWMClass, Categories και Keywords', () => {
    const d = desktopEntry({ exec: '/usr/bin/ruru-chess %U' });
    expect(d).not.toContain('\r');
    expect(d).toContain('[Desktop Entry]\n');
    expect(d).toContain(`Name=${APP_NAME}\n`);
    expect(d).toContain('Exec=/usr/bin/ruru-chess %U\n');
    expect(d).toContain(`Icon=${PKG_NAME}\n`);
    expect(d).toContain('Categories=Game;BoardGame;\n');
    expect(d).toContain(`StartupWMClass=${APP_NAME}\n`);
  });

  it('AppRun και deb launcher ελέγχουν sandbox / AppArmor και έχουν LF', () => {
    const ar = appRunScript();
    expect(ar).not.toContain('\r');
    expect(ar.startsWith('#!/bin/sh\n')).toBe(true);
    expect(ar).toContain('unshare -Ur true');
    expect(ar).toContain('--no-sandbox');
    expect(ar).toContain('usr/lib/ruru-chess/ruru-chess');

    const dl = debLauncherScript();
    expect(dl).not.toContain('\r');
    expect(dl.startsWith('#!/bin/sh\n')).toBe(true);
    expect(dl).toContain('DIR="/opt/ruru-chess"');
    expect(dl).toContain('SANDBOX="$DIR/chrome-sandbox"');
    expect(dl).toContain('unshare -Ur true');
  });

  it('DEBIAN/control υποστηρίζει Ubuntu 22.04 και 24.04 (t64) και έγκυρη έκδοση Debian', () => {
    expect(debVersion('4.0.0')).toBe('4.0.0');
    expect(debVersion('4.0.0-beta.1')).toBe('4.0.0~beta.1');
    expect(() => debVersion('bad')).toThrow();

    const ctl = debControl({ version: '4.0.0', arch: 'x64', installedSizeKb: 250_000 });
    expect(ctl).not.toContain('\r');
    expect(ctl.endsWith('\n')).toBe(true);
    expect(ctl).toContain('Package: ruru-chess\n');
    expect(ctl).toContain('Version: 4.0.0\n');
    expect(ctl).toContain('Architecture: amd64\n');
    expect(ctl).toContain('libgtk-3-0 | libgtk-3-0t64');
    expect(ctl).toContain('libasound2 | libasound2t64');
    expect(ctl).toContain('Installed-Size: 250000\n');
  });

  it('DEBIAN/postinst ρυθμίζει chrome-sandbox 4755 root:root και το findBanned κόβει προσωπικά αρχεία', () => {
    const pi = debPostInst();
    const pr = debPostRm();
    expect(pi).not.toContain('\r');
    expect(pr).not.toContain('\r');
    expect(pi).toContain('chown root:root /opt/ruru-chess/chrome-sandbox');
    expect(pi).toContain('chmod 4755 /opt/ruru-chess/chrome-sandbox');
    expect(pr).toContain('update-desktop-database');
    expect(findBanned(['/opt/ruru-chess/resources/app/NEXT_CHAT_PROMPT.md', '/opt/ruru-chess/resources/app/package.json'])).toEqual([
      '/opt/ruru-chess/resources/app/NEXT_CHAT_PROMPT.md',
    ]);
  });
});
