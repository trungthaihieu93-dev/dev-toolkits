import { addRcBlock } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { linuxInstall, requireLinuxPm } from './packages';

const BUILD_DEPS = [
  'build-essential',
  'curl',
  'git',
  'libssl-dev',
  'zlib1g-dev',
  'libbz2-dev',
  'libreadline-dev',
  'libsqlite3-dev',
  'libncursesw5-dev',
  'xz-utils',
  'tk-dev',
  'libxml2-dev',
  'libxmlsec1-dev',
  'libffi-dev',
  'liblzma-dev',
];

/** The pyenv wiki's Fedora build dependencies (zlib is zlib-ng-compat since Fedora 40). */
const DNF_BUILD_DEPS = [
  'make',
  'gcc',
  'patch',
  'curl',
  'git',
  'zlib-ng-compat-devel',
  'bzip2',
  'bzip2-devel',
  'readline-devel',
  'sqlite',
  'sqlite-devel',
  'openssl-devel',
  'tk-devel',
  'libffi-devel',
  'xz-devel',
  'libuuid-devel',
  'gdbm-devel',
  'libnsl2',
];

/** The pyenv wiki's Arch build dependencies. */
const PACMAN_BUILD_DEPS = [
  'base-devel',
  'curl',
  'git',
  'openssl',
  'zlib',
  'xz',
  'tk',
];

const PYENV_INSTALL = [
  'if [ -d "$HOME/.pyenv" ]; then',
  '  export PATH="$HOME/.pyenv/bin:$PATH"',
  '  pyenv update || git -C "$HOME/.pyenv" pull --ff-only',
  'else',
  '  curl -fsSL https://pyenv.run | bash',
  'fi',
  '"$HOME/.pyenv/bin/pyenv" --version',
].join('\n');

const PYENV_RC = [
  'export PYENV_ROOT="$HOME/.pyenv"',
  '[ -d "$PYENV_ROOT/bin" ] && export PATH="$PYENV_ROOT/bin:$PATH"',
  'eval "$(pyenv init -)"',
].join('\n');

const PYENV_PATH = [
  'export PYENV_ROOT="$HOME/.pyenv"',
  'export PATH="$PYENV_ROOT/bin:$PATH"',
];

/** How many stable 3.x minors back from the newest each choice goes. */
const MINORS_BACK: Record<string, number> = {
  latest: 0,
  'latest-1': 1,
  'latest-2': 2,
};

/**
 * User script: pick the newest patch of the stable CPython 3.x minor `back`
 * minors below the newest one listed by `pyenv install --list`, install it and
 * make it the global version.
 */
function pythonScript(back: number): string {
  const want = back + 1;
  return [
    ...PYENV_PATH,
    // Only plain X.Y.Z lines: drops pre-releases (a/b/rc), -dev, free-threaded (t) and other implementations.
    "list=$(pyenv install --list | sed -n 's/^ *\\(3\\.[0-9][0-9]*\\.[0-9][0-9]*\\) *$/\\1/p' | sort -t. -k2,2n -k3,3n)",
    'minors=$(printf \'%s\\n\' "$list" | cut -d. -f1,2 | uniq)',
    'count=$(printf \'%s\\n\' "$minors" | grep -c . || true)',
    `[ "$count" -ge ${want} ] || { echo "pyenv: found $count stable CPython 3.x minor(s), need ${want}" >&2; exit 1; }`,
    `minor=$(printf '%s\\n' "$minors" | tail -n ${want} | head -n 1)`,
    `ver=$(printf '%s\\n' "$list" | awk -F. -v m="$minor" '$1 "." $2 == m' | tail -n 1)`,
    'echo "pyenv: installing Python $ver"',
    'pyenv install -s "$ver"',
    'pyenv global "$ver"',
    'pyenv version',
  ].join('\n');
}

/** pyenv.run ships pyenv-virtualenv; clone it only when an older or manual install lacks it. */
const VIRTUALENV_INSTALL = [
  'd="$HOME/.pyenv/plugins/pyenv-virtualenv"',
  '[ -d "$d" ] || git clone https://github.com/pyenv/pyenv-virtualenv.git "$d"',
  addRcBlock('pyenv-virtualenv', 'eval "$(pyenv virtualenv-init -)"'),
].join('\n');

/** Linux installer of `pyenv`; metadata and options in toolchains/pyenv.ts. */
export const pyenvLinux: Installer = {
  async install(ic, choices) {
    const python = choiceString(choices, 'python');
    const addons = choiceList(choices, 'addons');
    const back = MINORS_BACK[python];
    if (python !== 'none' && back === undefined)
      throw new Error(`pyenv: unsupported python choice: ${python}`);
    const pm = requireLinuxPm(ic, 'pyenv: this component');

    ic.logger.log('Installing pyenv build dependencies');
    await ic.runner.asRoot(
      linuxInstall(
        pm,
        { apt: BUILD_DEPS, dnf: DNF_BUILD_DEPS, pacman: PACMAN_BUILD_DEPS },
        'pyenv',
      ),
      'pyenv: build deps',
    );
    ic.logger.log('Installing pyenv');
    await ic.runner.asUser(PYENV_INSTALL, 'pyenv: install');
    await ic.runner.asUser(addRcBlock('pyenv', PYENV_RC), 'pyenv: shell init');

    if (back !== undefined) {
      ic.logger.log(`Installing Python (${python}) with pyenv`);
      await ic.runner.asUser(pythonScript(back), 'pyenv: python');
    }

    for (const name of addons) {
      if (name !== 'pyenv-virtualenv')
        throw new Error(`pyenv: unknown add-on: ${name}`);
      await tryAddon(ic, `pyenv: add-on ${name}`, () =>
        ic.runner.asUser(VIRTUALENV_INSTALL, `pyenv: ${name}`),
      );
    }
  },
};
