import { addRcBlock, shQuote } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import type { LinuxPackageManager } from './packages';
import { tryAddon } from '../shared';

/** Puts jenv on PATH and initialises it in the current (user) shell. */
const JENV_INIT = [
  'export PATH="$HOME/.jenv/bin:$PATH"',
  'eval "$(jenv init -)"',
].join('\n');

/** JDK directories under /usr/lib/jvm per package manager (Arch: java-21-openjdk; Fedora also Temurin). */
const JDK_GLOBS: Record<LinuxPackageManager, string> = {
  apt: '/usr/lib/jvm/java-*-openjdk-*',
  dnf: '/usr/lib/jvm/java-*-openjdk* /usr/lib/jvm/temurin-*-jdk*',
  pacman: '/usr/lib/jvm/java-*-openjdk',
};

/** Clone or update jenv, then register every OpenJDK in /usr/lib/jvm (real dirs only, not the java-1.x symlinks). */
export function jenvInstallScript(pm: LinuxPackageManager = 'apt'): string {
  return [
    'if [ -d "$HOME/.jenv/.git" ]; then',
    '  git -C "$HOME/.jenv" pull --ff-only',
    'else',
    '  git clone https://github.com/jenv/jenv.git "$HOME/.jenv"',
    'fi',
    JENV_INIT,
    `for d in ${JDK_GLOBS[pm]}; do`,
    '  if [ -d "$d" ] && [ ! -L "$d" ]; then',
    '    jenv add "$d" || echo "could not register $d" >&2',
    '  fi',
    'done',
    'jenv versions',
  ].join('\n');
}

/** Linux installer of `jenv`; metadata and options in toolchains/jenv.ts. */
export const jenvLinux: Installer = {
  async install(ic, choices) {
    const global = choiceString(choices, 'global');
    const plugins = choiceList(choices, 'addons');

    ic.logger.log('Installing jenv');
    const pm = ic.platform.pm;
    await ic.runner.asUser(
      jenvInstallScript(pm === 'dnf' || pm === 'pacman' ? pm : 'apt'),
      'install jenv and register JDKs',
    );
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
      addRcBlock('jenv', JENV_INIT),
      'add jenv to shell rc files',
    );
  },
};
