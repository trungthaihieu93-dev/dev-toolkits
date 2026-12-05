import {
  addUserPath,
  wingetInstall,
  type WingetPackage,
} from '@dev-toolchain/core';
import { choiceList } from '../../options';
import type { InstallContext, Installer } from '../../types';
import { tryAddon } from '../shared';
import { expandExpr } from './ps';

/** winget packages per choice; LLVM, CMake and meson are machine-wide only. */
const COMPILER_PACKAGES: Record<string, readonly WingetPackage[]> = {
  clang: [{ id: 'LLVM.LLVM', scope: 'machine' }],
};
const BUILD_PACKAGES: Record<string, readonly WingetPackage[]> = {
  'cmake-ninja': [
    { id: 'Kitware.CMake', scope: 'machine' },
    { id: 'Ninja-build.Ninja', scope: 'any' },
  ],
  meson: [{ id: 'mesonbuild.meson', scope: 'machine' }],
};
const COMMON_PACKAGES: readonly WingetPackage[] = [
  { id: 'Ccache.Ccache', scope: 'any' },
];

/** clang and the build tools link with MSVC; installing Visual Studio is the user's call. */
const MSVC_CHECK = [
  "$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\\Installer\\vswhere.exe'",
  'if (-not ((Test-Path -LiteralPath $vswhere) -and (& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath))) {',
  '  Write-Warning \'cpp: no MSVC build tools found; install Visual Studio Build Tools with the C++ workload: winget install --id Microsoft.VisualStudio.2022.BuildTools --exact --override "--wait --quiet --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"\'',
  '}',
].join('\n');

/** winget packages for the chosen compilers and build systems, de-duplicated, in a stable order. */
export function cppWingetPackages(
  compilers: readonly string[],
  build: readonly string[],
): WingetPackage[] {
  const lookup = (
    table: Record<string, readonly WingetPackage[]>,
    value: string,
    what: string,
  ) => {
    const pkgs = table[value];
    if (!pkgs)
      throw new Error(`cpp: ${what} ${value} is not available on Windows`);
    return pkgs;
  };
  const all = [
    ...compilers.flatMap((c) => lookup(COMPILER_PACKAGES, c, 'compiler')),
    ...build.flatMap((b) => lookup(BUILD_PACKAGES, b, 'build system')),
    ...COMMON_PACKAGES,
  ];
  return all.filter((p, i) => all.findIndex((q) => q.id === p.id) === i);
}

const CONAN_SCRIPT = [
  'if (Get-Command uv -ErrorAction SilentlyContinue) { Invoke-Native uv tool install conan }',
  'elseif (Get-Command pipx -ErrorAction SilentlyContinue) { Invoke-Native pipx install conan }',
  "else { throw 'conan needs uv or pipx (python toolchain)' }",
  'Update-SessionPath',
  'Invoke-Native conan --version',
].join('\n');

const VCPKG_SCRIPT = [
  "if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'vcpkg needs git' }",
  `$root = ${expandExpr('%USERPROFILE%\\.vcpkg')}`,
  "if (Test-Path -LiteralPath (Join-Path $root '.git')) { Invoke-Native git -C $root pull --ff-only }",
  'else { Invoke-Native git clone https://github.com/microsoft/vcpkg.git $root }',
  "Invoke-Native (Join-Path $root 'bootstrap-vcpkg.bat') -disableMetrics",
  "[Environment]::SetEnvironmentVariable('VCPKG_ROOT', $root, 'User')",
  '$env:VCPKG_ROOT = $root',
  addUserPath('%USERPROFILE%\\.vcpkg'),
  'Invoke-Native vcpkg version',
].join('\n');

async function installAddon(ic: InstallContext, addon: string): Promise<void> {
  switch (addon) {
    case 'cppcheck':
      return ic.runner.asRoot(
        wingetInstall([{ id: 'Cppcheck.Cppcheck', scope: 'machine' }]),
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

/** Windows installer of `cpp`: LLVM/clang, CMake + Ninja, meson, ccache (machine-wide: admin). */
export const cppWindows: Installer = {
  needsAdmin: () => true,
  async install(ic, choices) {
    const compilers = choiceList(choices, 'compilers');
    const build = choiceList(choices, 'build');
    const addons = choiceList(choices, 'addons');

    ic.logger.log('Installing C/C++ toolchains');
    const versions = compilers.includes('clang')
      ? ['Invoke-Native clang --version']
      : [];
    await ic.runner.asRoot(
      [
        wingetInstall(cppWingetPackages(compilers, build)),
        MSVC_CHECK,
        ...versions,
      ].join('\n'),
      'cpp: packages',
    );
    for (const addon of addons) {
      await tryAddon(ic, `cpp add-on ${addon}`, () => installAddon(ic, addon));
    }
  },
};
