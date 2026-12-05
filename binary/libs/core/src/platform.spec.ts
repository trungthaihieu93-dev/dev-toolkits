import {
  detectPlatform,
  knownArch,
  linuxPackageManager,
  osFromNode,
  parseDistro,
} from './platform';
import { osRelease } from './system';

const release = (text: string) => () => osRelease(() => text);
const only =
  (...bins: string[]) =>
  (cmd: string) =>
    bins.includes(cmd);

describe('osFromNode', () => {
  it('maps the three supported platforms', () => {
    expect(osFromNode('linux')).toBe('linux');
    expect(osFromNode('darwin')).toBe('macos');
    expect(osFromNode('win32')).toBe('windows');
    expect(osFromNode('freebsd')).toBeUndefined();
  });
});

describe('parseDistro', () => {
  it('reads id, id_like, version and codename', () => {
    expect(
      parseDistro({
        ID: 'linuxmint',
        ID_LIKE: 'ubuntu debian',
        VERSION_ID: '22',
        UBUNTU_CODENAME: 'jammy',
      }),
    ).toEqual({
      id: 'linuxmint',
      idLike: ['ubuntu', 'debian'],
      versionId: '22',
      codename: 'jammy',
    });
    expect(parseDistro({})).toEqual({
      id: '',
      idLike: [],
      versionId: undefined,
      codename: undefined,
    });
  });
});

describe('linuxPackageManager', () => {
  const cases: [string, string, string[], string | undefined][] = [
    ['ubuntu', '', ['apt-get'], 'apt'],
    ['debian', '', ['apt-get'], 'apt'],
    ['linuxmint', 'ubuntu debian', ['apt-get'], 'apt'],
    ['fedora', '', ['dnf'], 'dnf'],
    ['rocky', 'rhel centos fedora', ['dnf'], 'dnf'],
    ['arch', '', ['pacman'], 'pacman'],
    ['manjaro', 'arch', ['pacman'], 'pacman'],
    // Unknown distro: the first package manager found on PATH.
    ['gentoo', '', ['pacman', 'dnf'], 'dnf'],
    // The family's binary is missing: fall back to what is installed.
    ['ubuntu', '', ['pacman'], 'pacman'],
    ['alpine', '', [], undefined],
  ];
  it.each(cases)('%s (like %s) with %j -> %s', (id, like, bins, pm) => {
    const distro = parseDistro({ ID: id, ID_LIKE: like });
    expect(linuxPackageManager(distro, only(...bins))).toBe(pm);
  });
});

describe('detectPlatform', () => {
  it('macOS always uses brew (bootstrapped when missing)', () => {
    expect(
      detectPlatform({
        platform: 'darwin',
        machine: 'arm64',
        hasCommand: only(),
      }),
    ).toEqual({ os: 'macos', arch: 'arm64', pm: 'brew' });
  });

  it('Windows uses winget', () => {
    expect(detectPlatform({ platform: 'win32', machine: 'x86_64' })).toEqual({
      os: 'windows',
      arch: 'amd64',
      pm: 'winget',
    });
  });

  it('Linux reads os-release and probes the package manager', () => {
    expect(
      detectPlatform({
        platform: 'linux',
        machine: 'aarch64',
        osRelease: release('ID=fedora\nVERSION_ID=42\nVERSION_CODENAME=""\n'),
        hasCommand: only('dnf'),
      }),
    ).toEqual({
      os: 'linux',
      arch: 'arm64',
      pm: 'dnf',
      distro: {
        id: 'fedora',
        idLike: [],
        versionId: '42',
        codename: undefined,
      },
    });
  });

  it('Linux without os-release still finds a package manager', () => {
    const p = detectPlatform({
      platform: 'linux',
      machine: 'x86_64',
      osRelease: () => {
        throw new Error('ENOENT');
      },
      hasCommand: only('apt-get'),
    });
    expect(p.pm).toBe('apt');
    expect(p.distro?.id).toBe('');
  });

  it('rejects unsupported systems and CPUs', () => {
    expect(() => detectPlatform({ platform: 'freebsd' })).toThrow(
      'unsupported operating system: freebsd',
    );
    expect(() =>
      detectPlatform({ platform: 'darwin', machine: 'riscv64' }),
    ).toThrow('unsupported architecture: riscv64');
  });

  it('detects the real host', () => {
    const p = detectPlatform();
    expect(['linux', 'macos', 'windows']).toContain(p.os);
  });
});

describe('unknown CPUs', () => {
  it('are "other" on Linux, so apt-only toolchains still work there', () => {
    const p = detectPlatform({
      platform: 'linux',
      machine: 'armv7l',
      osRelease: release('ID=raspbian\nID_LIKE=debian\n'),
      hasCommand: only('apt-get'),
    });
    expect(p).toMatchObject({ arch: 'other', pm: 'apt' });
    expect(() => knownArch(p)).toThrow('unsupported architecture');
    expect(knownArch({ os: 'windows', arch: 'arm64', pm: 'winget' })).toBe(
      'arm64',
    );
  });
});
