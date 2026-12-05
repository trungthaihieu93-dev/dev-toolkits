import { arch, hasCommand, osRelease } from './system';

/** Operating systems the installers target. */
export type Os = 'linux' | 'macos' | 'windows';

export const ALL_OS: readonly Os[] = ['linux', 'macos', 'windows'];

/** Package managers the installers know how to drive. */
export type PackageManager = 'apt' | 'dnf' | 'pacman' | 'brew' | 'winget';

/** Linux distribution facts from /etc/os-release. */
export interface Distro {
  id: string;
  idLike: string[];
  versionId?: string;
  codename?: string;
}

/** CPU architectures the macOS and Windows installers download for. */
export type Arch = 'amd64' | 'arm64';

/** Where the CLI runs: OS, CPU architecture and package manager. */
export interface Platform {
  os: Os;
  /**
   * `other` only on Linux, where most installers use the distribution's
   * packages and do not care; those that download CPU-specific binaries
   * resolve it themselves.
   */
  arch: Arch | 'other';
  /** Package manager installers use; undefined on Linux without apt, dnf or pacman. */
  pm?: PackageManager;
  /** Linux only. */
  distro?: Distro;
}

/** Map Node's process.platform to an Os; undefined when unsupported. */
export function osFromNode(platform: NodeJS.Platform): Os | undefined {
  switch (platform) {
    case 'linux':
      return 'linux';
    case 'darwin':
      return 'macos';
    case 'win32':
      return 'windows';
    default:
      return undefined;
  }
}

/** os-release id (or ID_LIKE entry) -> the package manager of that family. */
const FAMILY_PM: Record<string, PackageManager> = {
  debian: 'apt',
  ubuntu: 'apt',
  fedora: 'dnf',
  rhel: 'dnf',
  centos: 'dnf',
  arch: 'pacman',
};

/** Binary that proves a Linux package manager is usable. */
const PM_BINARY: Record<'apt' | 'dnf' | 'pacman', string> = {
  apt: 'apt-get',
  dnf: 'dnf',
  pacman: 'pacman',
};

export function parseDistro(release: Record<string, string>): Distro {
  return {
    id: release['ID'] ?? '',
    idLike: (release['ID_LIKE'] ?? '').split(/\s+/).filter(Boolean),
    versionId: release['VERSION_ID'] || undefined,
    codename:
      release['VERSION_CODENAME'] || release['UBUNTU_CODENAME'] || undefined,
  };
}

/**
 * The distro family's package manager when its binary exists; otherwise the
 * first of apt-get, dnf and pacman found on PATH; otherwise undefined.
 */
export function linuxPackageManager(
  distro: Distro,
  has: (cmd: string) => boolean,
): PackageManager | undefined {
  for (const id of [distro.id, ...distro.idLike]) {
    const pm = FAMILY_PM[id];
    if (pm && has(PM_BINARY[pm as keyof typeof PM_BINARY])) return pm;
  }
  return (['apt', 'dnf', 'pacman'] as const).find((pm) => has(PM_BINARY[pm]));
}

export interface DetectPlatformDeps {
  platform?: NodeJS.Platform;
  /** Machine name for arch(); defaults to os.machine(). */
  machine?: string;
  osRelease?: () => Record<string, string>;
  hasCommand?: (cmd: string) => boolean;
}

/** The platform's CPU for a download; throws for a CPU without one. */
export function knownArch(platform: Platform): Arch {
  if (platform.arch === 'other')
    throw new Error('unsupported architecture for this download');
  return platform.arch;
}

/**
 * Detect the platform; throws on an unsupported OS, or an unsupported CPU on
 * macOS and Windows (on Linux an unknown CPU is `other`).
 */
export function detectPlatform(deps: DetectPlatformDeps = {}): Platform {
  const nodePlatform = deps.platform ?? process.platform;
  const os = osFromNode(nodePlatform);
  if (!os)
    throw new Error(
      `unsupported operating system: ${nodePlatform} (dev-toolchain runs on Linux, macOS and Windows)`,
    );
  const cpuOf = () =>
    deps.machine === undefined ? arch() : arch(deps.machine);
  if (os === 'macos') return { os, arch: cpuOf(), pm: 'brew' };
  if (os === 'windows') return { os, arch: cpuOf(), pm: 'winget' };

  let cpu: Platform['arch'];
  try {
    cpu = cpuOf();
  } catch {
    cpu = 'other';
  }

  let release: Record<string, string> = {};
  try {
    release = (deps.osRelease ?? (() => osRelease()))();
  } catch {
    // No /etc/os-release: fall back to the binaries on PATH.
  }
  const distro = parseDistro(release);
  const pm = linuxPackageManager(distro, deps.hasCommand ?? hasCommand);
  return { os, arch: cpu, pm, distro };
}
