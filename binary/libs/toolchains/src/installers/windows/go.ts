import { knownArch } from '@dev-toolchain/core';
import { addUserPath, psQuote } from '@dev-toolchain/core';
import {
  installGithubBinaryWindows,
  latestRelease,
} from '../../github-release';
import { choiceList, choiceString } from '../../options';
import type { InstallContext, Installer } from '../../types';
import { GOLANGCI_LINT_FALLBACK_TAG } from '../linux/go';
import { tryAddon } from '../shared';
import { installZip, programDir } from './ps';

/** The newest Go zip for this CPU from go.dev (with its sha256), unpacked per user; no admin rights. */
function goInstallScript(arch: 'amd64' | 'arm64'): string {
  return [
    "$rel = @(Invoke-RestMethod -UseBasicParsing -Uri 'https://go.dev/dl/?mode=json')[0]",
    `$file = @($rel.files | Where-Object { $_.os -eq 'windows' -and $_.arch -eq ${psQuote(arch)} -and $_.kind -eq 'archive' })[0]`,
    `if (-not $file) { throw ${psQuote(`no Go zip for windows/${arch} on go.dev`)} }`,
    'Write-Output "Installing $($rel.version) ($($file.arch))"',
    installZip({
      urlExpr: '"https://go.dev/dl/$($file.filename)"',
      hashExpr: '$file.sha256',
      dest: programDir('Go'),
      pathDirs: ['bin'],
    }),
    addUserPath('%USERPROFILE%\\go\\bin'),
    'Invoke-Native go version',
  ].join('\n');
}

function goInstall(pkg: string): string {
  return `Invoke-Native go install ${psQuote(`${pkg}@latest`)}`;
}

async function golangciLintScript(ic: InstallContext): Promise<string> {
  const tag = await latestRelease(
    'golangci/golangci-lint',
    GOLANGCI_LINT_FALLBACK_TAG,
    ic.fetch,
    { onWarn: (message) => ic.warn(`go: ${message}`) },
  );
  const version = tag.replace(/^v/, '');
  const name = `golangci-lint-${version}-windows-${knownArch(ic.platform)}`;
  const base = `https://github.com/golangci/golangci-lint/releases/download/${tag}`;
  return [
    installGithubBinaryWindows({
      url: `${base}/${name}.zip`,
      sha256Url: `${base}/golangci-lint-${version}-checksums.txt`,
      binName: 'golangci-lint.exe',
      archive: 'zip',
      innerPath: `${name}/golangci-lint.exe`,
    }),
    'Invoke-Native golangci-lint --version',
  ].join('\n');
}

/** Windows installer of `go`; metadata and options in toolchains/go.ts. */
export const goWindows: Installer = {
  async install(ic, choices) {
    const version = choiceString(choices, 'version');
    if (version !== 'latest')
      throw new Error(`go: unsupported version choice: ${version}`);
    const addons = choiceList(choices, 'addons');

    ic.logger.log('Installing Go (latest)');
    await ic.runner.asUser(
      goInstallScript(knownArch(ic.platform)),
      'go: download + install',
    );
    for (const name of addons) {
      const label = `go: ${name}`;
      switch (name) {
        case 'gopls':
          await tryAddon(ic, `go: add-on ${name}`, () =>
            ic.runner.asUser(goInstall('golang.org/x/tools/gopls'), label),
          );
          break;
        case 'delve':
          await tryAddon(ic, `go: add-on ${name}`, () =>
            ic.runner.asUser(
              goInstall('github.com/go-delve/delve/cmd/dlv'),
              label,
            ),
          );
          break;
        case 'golangci-lint':
          await tryAddon(ic, `go: add-on ${name}`, async () =>
            ic.runner.asUser(await golangciLintScript(ic), label),
          );
          break;
        default:
          throw new Error(`go: unknown add-on: ${name}`);
      }
    }
  },
};
