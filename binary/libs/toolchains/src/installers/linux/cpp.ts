import { addRcBlock } from '@dev-toolchain/core';
import { choiceList } from '../../options';
import type { InstallContext, Installer } from '../../types';
import { tryAddon } from '../shared';
import {
  linuxInstall,
  requireLinuxPm,
  type LinuxPackageManager,
} from './packages';

type PerPm = Record<LinuxPackageManager, readonly string[]>;

const COMPILER_PACKAGES: Record<string, PerPm> = {
  gcc: {
    apt: ['build-essential', 'gcc', 'g++', 'gdb'],
    dnf: ['gcc', 'gcc-c++', 'gdb', 'make'],
    pacman: ['gcc', 'gdb', 'make'],
  },
  clang: {
    apt: ['clang', 'clangd', 'clang-format', 'clang-tidy', 'lld', 'lldb'],
    // clangd, clang-format and clang-tidy ship in clang-tools-extra (Fedora) and clang (Arch).
    dnf: ['clang', 'clang-tools-extra', 'lld', 'lldb'],
    pacman: ['clang', 'lld', 'lldb'],
  },
};

const BUILD_PACKAGES: Record<string, PerPm> = {
  'cmake-ninja': {
    apt: ['cmake', 'ninja-build'],
    dnf: ['cmake', 'ninja-build'],
    pacman: ['cmake', 'ninja'],
  },
  meson: { apt: ['meson'], dnf: ['meson'], pacman: ['meson'] },
  make: { apt: ['make'], dnf: ['make'], pacman: ['make'] },
};

/** Installed whatever the compiler/build choices are. Fedora's and Arch's gdb are multi-arch already. */
const COMMON_PACKAGES: PerPm = {
  apt: [
    'pkg-config',
    'autoconf',
    'automake',
    'libtool',
    'bison',
    'flex',
    'ccache',
    'valgrind',
    'binutils',
    'gdb-multiarch',
    'make',
  ],
  dnf: [
    'pkgconf-pkg-config',
    'autoconf',
    'automake',
    'libtool',
    'bison',
    'flex',
    'ccache',
    'valgrind',
    'binutils',
    'make',
  ],
  pacman: [
    'pkgconf',
    'autoconf',
    'automake',
    'libtool',
    'bison',
    'flex',
    'ccache',
    'valgrind',
    'binutils',
    'make',
  ],
};

const VERSION_COMMANDS: Record<string, string> = {
  gcc: 'gcc --version | head -n1',
  clang: 'clang --version | head -n1',
};

/** Packages for the chosen compilers and build systems, de-duplicated, in a stable order. */
export function cppPackages(
  compilers: readonly string[],
  build: readonly string[],
  pm: LinuxPackageManager = 'apt',
): string[] {
  const lookup = (
    table: Record<string, PerPm>,
    value: string,
    what: string,
  ) => {
    const pkgs = table[value]?.[pm];
    if (!pkgs) throw new Error(`cpp: unknown ${what}: ${value}`);
    return pkgs;
  };
  return [
    ...new Set([
      ...compilers.flatMap((c) => lookup(COMPILER_PACKAGES, c, 'compiler')),
      ...build.flatMap((b) => lookup(BUILD_PACKAGES, b, 'build system')),
      ...COMMON_PACKAGES[pm],
    ]),
  ];
}

const CONAN_SCRIPT = [
  'if command -v uv >/dev/null 2>&1; then',
  '  uv tool install conan',
  'elif command -v pipx >/dev/null 2>&1; then',
  '  pipx install conan',
  'else',
  "  echo 'conan needs uv or pipx (install the python component first)' >&2",
  '  exit 1',
  'fi',
].join('\n');

const VCPKG_SCRIPT = [
  'if [ -d "$HOME/.vcpkg/.git" ]; then',
  '  git -C "$HOME/.vcpkg" pull --ff-only',
  'else',
  '  git clone https://github.com/microsoft/vcpkg "$HOME/.vcpkg"',
  'fi',
  '"$HOME/.vcpkg/bootstrap-vcpkg.sh" -disableMetrics',
  addRcBlock(
    'vcpkg',
    'export VCPKG_ROOT="$HOME/.vcpkg"\nexport PATH="$VCPKG_ROOT:$PATH"',
  ),
].join('\n');

/** One add-on = one or more runner steps; a failure becomes a warning. */
async function installAddon(
  ic: InstallContext,
  pm: LinuxPackageManager,
  addon: string,
): Promise<void> {
  const same = (pkgs: readonly string[]) =>
    linuxInstall(pm, { apt: pkgs, dnf: pkgs, pacman: pkgs }, 'cpp');
  switch (addon) {
    case 'cppcheck':
      return ic.runner.asRoot(same(['cppcheck']), 'cpp: cppcheck');
    case 'conan':
      return ic.runner.asUser(CONAN_SCRIPT, 'cpp: conan');
    case 'vcpkg':
      // bootstrap-vcpkg.sh downloads with curl; vcpkg itself needs zip/unzip/tar.
      await ic.runner.asRoot(
        same(['git', 'curl', 'zip', 'unzip', 'tar']),
        'cpp: vcpkg prerequisites',
      );
      return ic.runner.asUser(VCPKG_SCRIPT, 'cpp: vcpkg');
    default:
      throw new Error(`unknown add-on: ${addon}`);
  }
}

/** Linux installer of `cpp`; metadata and options in toolchains/cpp.ts. */
export const cppLinux: Installer = {
  async install(ic, choices) {
    const pm = requireLinuxPm(ic, 'cpp');
    const compilers = choiceList(choices, 'compilers');
    const build = choiceList(choices, 'build');
    const addons = choiceList(choices, 'addons');

    ic.logger.log('Installing C/C++ toolchains');
    const versions = compilers
      .map((c) => VERSION_COMMANDS[c])
      .filter((cmd): cmd is string => Boolean(cmd));
    await ic.runner.asRoot(
      [
        linuxInstall(pm, { [pm]: cppPackages(compilers, build, pm) }, 'cpp'),
        ...versions,
      ].join('\n'),
      'cpp: packages',
    );

    for (const addon of addons) {
      await tryAddon(ic, `cpp add-on ${addon}`, () =>
        installAddon(ic, pm, addon),
      );
    }
  },
};
