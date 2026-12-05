import { shQuote, writeUserProfileBlock } from '@dev-toolchain/core';
import { choiceBool, choiceList } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { requireBrew } from './brew';
import { brewStep } from './profile';

/**
 * Homebrew's `python` alias (the newest python@3.x) installs python3/pip3;
 * the unversioned `python` and `pip` live in its libexec/bin, which this
 * puts first on PATH at login (the Linux python-is-python3 equivalent).
 */
const PYTHON_PROFILE = [
  'if [ -n "${HOMEBREW_PREFIX:-}" ] && [ -d "$HOMEBREW_PREFIX/opt/python/libexec/bin" ]; then',
  '  case ":$PATH:" in *:"$HOMEBREW_PREFIX/opt/python/libexec/bin":*) ;; *) export PATH="$HOMEBREW_PREFIX/opt/python/libexec/bin:$PATH" ;; esac',
  'fi',
].join('\n');

/** macOS installer of `python` (Homebrew python + pipx, uv's installer); metadata and options in toolchains/python.ts. */
export const pythonMacos: Installer = {
  async install(ic, choices) {
    const withUv = choiceBool(choices, 'uv');
    const withPipx = choiceBool(choices, 'pipx');
    const addons = choiceList(choices, 'addons');
    requireBrew(ic, 'python');

    ic.logger.log('Installing Python 3 (Homebrew)');
    const verify = ['python3 --version', 'pip3 --version'];
    if (withPipx) verify.push('pipx --version');
    await ic.runner.asUser(
      brewStep(withPipx ? ['python', 'pipx'] : ['python'], verify.join('\n')),
      'python: brew packages',
    );
    await ic.runner.asUser(
      writeUserProfileBlock('python', PYTHON_PROFILE),
      'python: profile',
    );

    if (withUv) {
      ic.logger.log('Installing uv (latest)');
      await ic.runner.asUser(
        'curl -LsSf https://astral.sh/uv/install.sh | sh; uv --version',
        'python: uv',
      );
    }

    if (addons.length === 0) return;
    const installer = withUv
      ? 'uv tool install'
      : withPipx
        ? 'pipx install'
        : undefined;
    if (!installer) {
      ic.warn(
        `python: add-ons skipped (${addons.join(', ')}): they need uv or pipx`,
      );
      return;
    }
    for (const name of addons) {
      await tryAddon(ic, `python: add-on ${name}`, () =>
        ic.runner.asUser(`${installer} ${shQuote(name)}`, `python: ${name}`),
      );
    }
  },
};
