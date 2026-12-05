import { knownArch } from '@dev-toolchain/core';
import { writeUserProfileBlock } from '@dev-toolchain/core';
import { choiceList } from '../../options';
import type { InstallContext, Installer } from '../../types';
import { tryAddon } from '../shared';
import { XCODE_CLT_CHECK, requireBrew } from './brew';
import { brewStep, macRcBlock } from './profile';

/**
 * Homebrew formulae per compiler. Apple clang, lldb and make come with the
 * Command Line Tools; `gcc` installs gcc-N/g++-N (the plain names stay
 * Apple clang). gdb only debugs native processes on Intel Macs.
 */
function compilerPackages(
  compiler: string,
  arch: 'amd64' | 'arm64',
): readonly string[] | undefined {
  switch (compiler) {
    case 'gcc':
      return arch === 'amd64' ? ['gcc', 'gdb'] : ['gcc'];
    case 'clang':
      // llvm (keg-only) brings clangd, clang-format, clang-tidy; lld is a separate formula.
      return ['llvm', 'lld'];
    default:
      return undefined;
  }
}

/** `make` is GNU make 4 (installed as gmake next to the CLT's make 3.81). */
const BUILD_PACKAGES: Record<string, readonly string[]> = {
  'cmake-ninja': ['cmake', 'ninja'],
  meson: ['meson'],
  make: ['make'],
};

/** Installed whatever the choices are (valgrind does not support macOS). */
const COMMON_PACKAGES = [
  'pkgconf',
  'autoconf',
  'automake',
  'libtool',
  'bison',
  'flex',
  'ccache',
];

const VERSION_COMMANDS: Record<string, string> = {
  gcc: 'for g in "$HOMEBREW_PREFIX"/bin/gcc-[0-9]*; do if [ -x "$g" ]; then "$g" --version | head -n1; break; fi; done',
  clang: '"$HOMEBREW_PREFIX/opt/llvm/bin/clang" --version | head -n1',
};

/**
 * Homebrew's llvm is keg-only; append its bin to PATH so clangd,
 * clang-format and clang-tidy are found while Apple's clang stays the
 * default compiler (what Xcode builds expect).
 */
const LLVM_PROFILE = [
  'if [ -n "${HOMEBREW_PREFIX:-}" ] && [ -d "$HOMEBREW_PREFIX/opt/llvm/bin" ]; then',
  '  case ":$PATH:" in *:"$HOMEBREW_PREFIX/opt/llvm/bin":*) ;; *) export PATH="$PATH:$HOMEBREW_PREFIX/opt/llvm/bin" ;; esac',
  'fi',
].join('\n');

/** Formulae for the chosen compilers and build systems, de-duplicated, in a stable order. */
export function cppPackagesMacos(
  compilers: readonly string[],
  build: readonly string[],
  arch: 'amd64' | 'arm64' = 'arm64',
): string[] {
  const pkgs: string[] = [];
  for (const c of compilers) {
    const p = compilerPackages(c, arch);
    if (!p) throw new Error(`cpp: unknown compiler: ${c}`);
    pkgs.push(...p);
  }
  for (const b of build) {
    const p = BUILD_PACKAGES[b];
    if (!p) throw new Error(`cpp: unknown build system: ${b}`);
    pkgs.push(...p);
  }
  return [...new Set([...pkgs, ...COMMON_PACKAGES])];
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

/** git, curl, zip, unzip and tar ship with macOS and the Command Line Tools. */
const VCPKG_SCRIPT = [
  'if [ -d "$HOME/.vcpkg/.git" ]; then',
  '  git -C "$HOME/.vcpkg" pull --ff-only',
  'else',
  '  git clone https://github.com/microsoft/vcpkg "$HOME/.vcpkg"',
  'fi',
  '"$HOME/.vcpkg/bootstrap-vcpkg.sh" -disableMetrics',
  macRcBlock(
    'vcpkg',
    'export VCPKG_ROOT="$HOME/.vcpkg"\nexport PATH="$VCPKG_ROOT:$PATH"',
  ),
].join('\n');

function installAddon(ic: InstallContext, addon: string): Promise<void> {
  switch (addon) {
    case 'cppcheck':
      return ic.runner.asUser(
        brewStep(['cppcheck'], 'cppcheck --version'),
        'cpp: cppcheck',
      );
    case 'conan':
      return ic.runner.asUser(CONAN_SCRIPT, 'cpp: conan');
    case 'vcpkg':
      return ic.runner.asUser(VCPKG_SCRIPT, 'cpp: vcpkg');
    default:
      throw new Error(`unknown add-on: ${addon}`);
  }
}

/**
 * macOS installer of `cpp`: the Xcode Command Line Tools plus Homebrew
 * llvm, cmake, ninja, ccache and friends, all as the user. Metadata and
 * options in toolchains/cpp.ts.
 */
export const cppMacos: Installer = {
  async install(ic, choices) {
    requireBrew(ic, 'cpp');
    const compilers = choiceList(choices, 'compilers');
    const build = choiceList(choices, 'build');
    const addons = choiceList(choices, 'addons');

    ic.logger.log('Installing C/C++ toolchains (Homebrew)');
    const versions = compilers
      .map((c) => VERSION_COMMANDS[c])
      .filter((cmd): cmd is string => Boolean(cmd));
    await ic.runner.asUser(
      [
        XCODE_CLT_CHECK,
        brewStep(
          cppPackagesMacos(compilers, build, knownArch(ic.platform)),
          ['clang --version | head -n1', ...versions].join('\n'),
        ),
      ].join('\n'),
      'cpp: packages',
    );
    if (compilers.includes('clang')) {
      await ic.runner.asUser(
        writeUserProfileBlock('llvm', LLVM_PROFILE),
        'cpp: llvm profile',
      );
    }

    for (const addon of addons) {
      await tryAddon(ic, `cpp add-on ${addon}`, () => installAddon(ic, addon));
    }
  },
};
