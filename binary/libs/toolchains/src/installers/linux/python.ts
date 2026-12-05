import { shQuote } from '@dev-toolchain/core';
import { choiceBool, choiceList } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { linuxInstall, requireLinuxPm } from './packages';

const APT_PACKAGES = [
  'python3',
  'python3-pip',
  'python3-venv',
  'python3-dev',
  'python3-setuptools',
  'python3-wheel',
  'python-is-python3',
  'pipx',
  'build-essential',
  'libffi-dev',
  'libssl-dev',
];

const DNF_PACKAGES = [
  'python3',
  'python3-pip',
  'python3-devel',
  'python3-setuptools',
  'python3-wheel',
  'python-unversioned-command',
  'pipx',
  'gcc',
  'libffi-devel',
  'openssl-devel',
];

const PACMAN_PACKAGES = [
  'python',
  'python-pip',
  'python-setuptools',
  'python-wheel',
  'python-pipx',
  'base-devel',
  'libffi',
  'openssl',
];

const PIPX_NAMES = new Set(['pipx', 'python-pipx']);

/** Linux installer of `python`; metadata and options in toolchains/python.ts. */
export const pythonLinux: Installer = {
  async install(ic, choices) {
    const withUv = choiceBool(choices, 'uv');
    const withPipx = choiceBool(choices, 'pipx');
    const addons = choiceList(choices, 'addons');
    const pm = requireLinuxPm(ic, 'python: this component');

    ic.logger.log('Installing Python 3 toolchain');
    await ic.runner.asRoot(
      [
        linuxInstall(
          pm,
          {
            [pm]: {
              apt: APT_PACKAGES,
              dnf: DNF_PACKAGES,
              pacman: PACMAN_PACKAGES,
            }[pm].filter((p) => withPipx || !PIPX_NAMES.has(p)),
          },
          'python',
        ),
        '# Debian/Ubuntu only ship pip3; provide the plain `pip` name too',
        'if ! command -v pip >/dev/null && command -v pip3 >/dev/null; then',
        '  ln -s "$(command -v pip3)" /usr/local/bin/pip',
        'fi',
        'python3 --version; pip --version',
      ].join('\n'),
      `python: ${pm} packages`,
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
