import { wingetInstall } from '@dev-toolchain/core';
import { choiceBool, choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { runRemoteScript } from './ps';

/** Pick the Node.js version from nodejs.org's release index, like nvm's lts/node aliases. */
const NODE_VERSION: Record<string, string> = {
  lts: '$v = @($idx | Where-Object { $_.lts })[0].version',
  current: '$v = $idx[0].version',
  'lts-prev': [
    "$majors = @($idx | Where-Object { $_.lts } | ForEach-Object { [int]$_.version.TrimStart('v').Split('.')[0] } | Select-Object -Unique)",
    "if ($majors.Count -lt 2) { throw 'could not determine the previous Node LTS' }",
    '$v = @($idx | Where-Object { $_.lts -and $_.version -like "v$($majors[1]).*" })[0].version',
  ].join('\n'),
};

/** nvm-windows reads NVM_HOME and NVM_SYMLINK; load them from the registry after its install. */
const NVM_ENV =
  "foreach ($n in 'NVM_HOME', 'NVM_SYMLINK') { $val = [Environment]::GetEnvironmentVariable($n, 'User'); if (-not $val) { $val = [Environment]::GetEnvironmentVariable($n, 'Machine') }; if ($val) { Set-Item -LiteralPath \"Env:$n\" -Value $val } }";

/** Corepack ships with Node up to 24 only; install it from npm when it is missing. */
function corepackScript(tool: 'pnpm' | 'yarn'): string {
  return [
    'if (-not (Get-Command corepack -ErrorAction SilentlyContinue)) { Invoke-Native npm install -g corepack; Update-SessionPath }',
    `Invoke-Native corepack enable ${tool}`,
    "$env:COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'",
    `Invoke-Native ${tool} --version`,
  ].join('\n');
}

const ADDON_SCRIPTS: Record<string, string> = {
  pnpm: corepackScript('pnpm'),
  yarn: corepackScript('yarn'),
  typescript: [
    'Invoke-Native npm install -g typescript tsx',
    'Update-SessionPath',
    'Invoke-Native tsc --version',
    'Invoke-Native tsx --version',
  ].join('\n'),
};

/**
 * Windows installer of `nvm-bun`: bun's install.ps1 and nvm-windows. Switching
 * the active Node (`nvm use`) creates a symlink under NVM_SYMLINK, which needs
 * an elevated terminal, so that step is a root step.
 */
export const nvmBunWindows: Installer = {
  isPresent: (p) => p.exists(`${p.ctx.home}\\.bun\\bin\\bun.exe`),
  needsAdmin: () => true,
  async install(ic, choices) {
    const node = choiceString(choices, 'node');
    const withBun = choiceBool(choices, 'bun');
    const addons = choiceList(choices, 'addons');
    const pick = NODE_VERSION[node];
    if (!pick) throw new Error(`nvm-bun: unsupported node choice: ${node}`);

    if (withBun) {
      ic.logger.log('Installing bun (latest)');
      await ic.runner.asUser(
        [
          runRemoteScript('https://bun.sh/install.ps1'),
          'Update-SessionPath',
          'Invoke-Native bun --version',
        ].join('\n'),
        'nvm-bun: bun',
      );
    }

    ic.logger.log(`Installing nvm-windows and Node ${node}`);
    await ic.runner.asUser(
      wingetInstall([{ id: 'CoreyButler.NVMforWindows' }]),
      'nvm-bun: nvm-windows',
    );
    await ic.runner.asRoot(
      [
        NVM_ENV,
        "$idx = Invoke-RestMethod -UseBasicParsing -Uri 'https://nodejs.org/dist/index.json'",
        pick,
        "$v = $v.TrimStart('v')",
        'Write-Output "Node $v"',
        'Invoke-Native nvm install $v',
        'Invoke-Native nvm use $v',
        'Update-SessionPath',
        'Invoke-Native node --version',
      ].join('\n'),
      'nvm-bun: node (nvm use needs an elevated terminal)',
    );

    for (const name of addons) {
      const script = ADDON_SCRIPTS[name];
      if (!script) throw new Error(`nvm-bun: unknown add-on: ${name}`);
      await tryAddon(ic, `nvm-bun: add-on ${name}`, () =>
        ic.runner.asUser(`${NVM_ENV}\n${script}`, `nvm-bun: ${name}`),
      );
    }
  },
};
