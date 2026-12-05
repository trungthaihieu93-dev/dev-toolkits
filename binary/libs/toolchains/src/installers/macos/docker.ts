import { shQuote } from '@dev-toolchain/core';
import { choiceList } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { requireBrew } from './brew';
import { brewStep } from './profile';

/** Docker Desktop's Homebrew cask (formerly `docker`). */
export const DOCKER_DESKTOP_CASK = 'docker-desktop';

/** Add-ons are Homebrew formulae of the same name; each prints its version. */
const ADDONS: Record<string, string> = {
  lazydocker: 'lazydocker --version',
  dive: 'dive --version',
  hadolint: 'hadolint --version',
};

/**
 * macOS installer of `docker`: Docker Desktop from Homebrew (it asks for
 * the sudo password itself to install its helpers). The `group` option is
 * Linux-only. Metadata and options in toolchains/docker.ts.
 */
export const dockerMacos: Installer = {
  async install(ic, choices) {
    requireBrew(ic, 'docker');
    const addons = choiceList(choices, 'addons');
    for (const name of addons)
      if (!ADDONS[name]) throw new Error(`docker: unknown add-on: ${name}`);

    ic.logger.log('Installing Docker Desktop (Homebrew cask)');
    await ic.runner.asUser(
      brewStep(
        [`cask:${DOCKER_DESKTOP_CASK}`],
        `brew list --cask ${shQuote(DOCKER_DESKTOP_CASK)} >/dev/null`,
      ),
      'docker: Docker Desktop',
    );
    ic.warn(
      'docker: start Docker Desktop once (open -a Docker) to finish its setup; the docker CLI works after that',
    );

    for (const name of addons) {
      const verify = ADDONS[name] as string;
      await tryAddon(ic, `docker add-on ${name}`, () =>
        ic.runner.asUser(brewStep([name], verify), `docker: ${name}`),
      );
    }
  },
};
