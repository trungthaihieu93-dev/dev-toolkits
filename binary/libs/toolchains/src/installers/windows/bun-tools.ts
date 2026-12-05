import { psQuote } from '@dev-toolchain/core';
import { choiceList } from '../../options';
import type { Installer } from '../../types';

/** Windows installer of `bun-tools`; metadata and options in toolchains/bun-tools.ts. */
export const bunToolsWindows: Installer = {
  async install(ic, choices) {
    const packages = choiceList(choices, 'packages');
    if (packages.length === 0) {
      ic.logger.log('bun-tools: no packages selected, nothing to install');
      return;
    }
    ic.logger.log(`Installing ${packages.join(' ')} with bun`);
    await ic.runner.asUser(
      [
        "if (-not (Get-Command bun -ErrorAction SilentlyContinue)) { throw 'bun not found; install it with the nvm-bun toolchain' }",
        '$failed = @()',
        `foreach ($p in @(${packages.map(psQuote).join(', ')})) {`,
        '  Write-Output "--> bun add -g $p@latest"',
        '  & bun add -g "$p@latest"',
        '  if ($LASTEXITCODE -ne 0) { $failed += $p }',
        '}',
        '# let packages that download platform binaries in postinstall do so',
        '& bun pm -g trust --all | Out-Null',
        'if ($failed.Count -gt 0) { throw "FAILED packages: $($failed -join \' \')" }',
      ].join('\n'),
      'bun-tools: bun add -g',
    );
  },
};
