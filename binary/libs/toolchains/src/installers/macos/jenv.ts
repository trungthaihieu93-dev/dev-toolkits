import { shQuote } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { requireBrew } from './brew';
import { JVM_DIR } from './java';
import { brewStep, macRcBlock } from './profile';

/** Same init as Linux, so the rc block is identical; Homebrew's jenv is already on PATH. */
const JENV_INIT = [
  'export PATH="$HOME/.jenv/bin:$PATH"',
  'eval "$(jenv init -)"',
].join('\n');

/**
 * User script: install jenv with Homebrew and register every JDK in
 * /Library/Java/JavaVirtualMachines (symlinks included: the Homebrew JDKs
 * are linked there by the java component).
 */
const JENV_INSTALL = [
  brewStep(['jenv'], 'jenv --version'),
  JENV_INIT,
  'mkdir -p "$HOME/.jenv/versions"',
  `for d in ${shQuote(JVM_DIR)}/*.jdk; do`,
  '  if [ -d "$d/Contents/Home" ]; then',
  '    jenv add "$d/Contents/Home" || echo "could not register $d" >&2',
  '  fi',
  'done',
  'jenv versions',
].join('\n');

/** macOS installer of `jenv`; metadata and options in toolchains/jenv.ts. */
export const jenvMacos: Installer = {
  async install(ic, choices) {
    const global = choiceString(choices, 'global');
    const plugins = choiceList(choices, 'addons');
    requireBrew(ic, 'jenv');

    ic.logger.log('Installing jenv (Homebrew)');
    await ic.runner.asUser(JENV_INSTALL, 'install jenv and register JDKs');
    for (const plugin of plugins) {
      await tryAddon(ic, `jenv plugin ${plugin}`, () =>
        ic.runner.asUser(
          `${JENV_INIT}\njenv enable-plugin ${shQuote(plugin)}`,
          `enable jenv plugin ${plugin}`,
        ),
      );
    }
    // Switch later with `jenv global <v>` / `jenv local <v>`.
    await tryAddon(
      ic,
      `setting the jenv global version to ${global} (JDK ${global} not registered?)`,
      () =>
        ic.runner.asUser(
          `${JENV_INIT}\njenv global ${shQuote(global)}\njenv version`,
          `set jenv global ${global}`,
        ),
    );
    await ic.runner.asUser(
      macRcBlock('jenv', JENV_INIT),
      'add jenv to shell rc files',
    );
  },
};
