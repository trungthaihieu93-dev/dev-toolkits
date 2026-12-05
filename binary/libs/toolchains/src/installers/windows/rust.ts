import { knownArch } from '@dev-toolchain/core';
import { psQuote } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { remoteHashExpr } from './ps';

/** Warn when no MSVC linker is around: rustc's default Windows target links with link.exe. */
const MSVC_CHECK = [
  "$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\\Installer\\vswhere.exe'",
  '$msvc = (Get-Command link.exe -ErrorAction SilentlyContinue) -or ((Test-Path -LiteralPath $vswhere) -and (& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath))',
  "if (-not $msvc) { Write-Warning 'rust: no MSVC build tools found; install the cpp toolchain or Visual Studio Build Tools (C++ workload) before building crates' }",
].join('\n');

function rustupScript(
  arch: 'amd64' | 'arm64',
  toolchain: string,
  components: readonly string[],
): string {
  const triple =
    arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  const base = `https://static.rust-lang.org/rustup/dist/${triple}/rustup-init.exe`;
  const tc = psQuote(toolchain);
  const lines = [
    MSVC_CHECK,
    'if (Get-Command rustup -ErrorAction SilentlyContinue) {',
    '  & rustup self update',
    `  Invoke-Native rustup update ${tc}`,
    '} else {',
    "  $exe = Join-Path ([IO.Path]::GetTempPath()) 'rustup-init.exe'",
    `  Invoke-WebRequest -UseBasicParsing -Uri ${psQuote(base)} -OutFile $exe`,
    `  $expected = ${remoteHashExpr(`${base}.sha256`)}`,
    "  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash -ne $expected) { throw 'checksum mismatch for rustup-init.exe' }",
    `  Invoke-Native $exe -y --profile default --default-toolchain ${tc}`,
    '  Remove-Item -LiteralPath $exe -Force',
    '  Update-SessionPath',
    '}',
    `Invoke-Native rustup default ${tc}`,
  ];
  if (components.length > 0)
    lines.push(
      `Invoke-Native rustup component add ${components.map(psQuote).join(' ')}`,
    );
  lines.push('Invoke-Native rustc --version', 'Invoke-Native cargo --version');
  return lines.join('\n');
}

/** Windows installer of `rust`; metadata and options in toolchains/rust.ts. */
export const rustWindows: Installer = {
  async install(ic, choices) {
    const toolchain = choiceString(choices, 'toolchain');
    const components = choiceList(choices, 'components');
    const addons = choiceList(choices, 'addons');

    ic.logger.log('Installing Rust via rustup');
    await ic.runner.asUser(
      rustupScript(knownArch(ic.platform), toolchain, components),
      'rust: rustup',
    );
    for (const name of addons) {
      await tryAddon(ic, `rust: add-on ${name}`, () =>
        ic.runner.asUser(
          `Invoke-Native cargo install --locked ${psQuote(name)}`,
          `rust: ${name}`,
        ),
      );
    }
  },
};
