import { writeUserProfileBlock } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { requireBrew } from './brew';
import { brewStep } from './profile';

/** Go itself is on PATH through brew shellenv; this adds the user's ~/go/bin. */
const GO_PROFILE =
  'case ":$PATH:" in *:"$HOME/go/bin":*) ;; *) export PATH="$PATH:$HOME/go/bin" ;; esac';

/** `go install` as the user; ~/go/bin is not on PATH yet in this run. */
function goInstall(pkg: string): string {
  return ['export PATH="$HOME/go/bin:$PATH"', `go install ${pkg}@latest`].join(
    '\n',
  );
}

/** macOS installer of `go` (Homebrew `go`); metadata and options in toolchains/go.ts. */
export const goMacos: Installer = {
  async install(ic, choices) {
    const version = choiceString(choices, 'version');
    if (version !== 'latest')
      throw new Error(`go: unsupported version choice: ${version}`);
    const addons = choiceList(choices, 'addons');
    requireBrew(ic, 'go');

    ic.logger.log('Installing Go (latest, Homebrew)');
    await ic.runner.asUser(brewStep(['go'], 'go version'), 'go: brew install');
    await ic.runner.asUser(
      writeUserProfileBlock('go', GO_PROFILE),
      'go: profile',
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
          await tryAddon(ic, `go: add-on ${name}`, () =>
            ic.runner.asUser(
              brewStep(['golangci-lint'], 'golangci-lint --version'),
              label,
            ),
          );
          break;
        default:
          throw new Error(`go: unknown add-on: ${name}`);
      }
    }
  },
};
