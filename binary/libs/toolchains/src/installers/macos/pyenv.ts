import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { XCODE_CLT_CHECK, requireBrew } from './brew';
import { brewStep, macRcBlock } from './profile';

/** The pyenv wiki's macOS build dependencies (Homebrew names; tcl-tk 9 builds tkinter for 3.13+). */
export const BUILD_DEPS = [
  'openssl@3',
  'readline',
  'sqlite',
  'xz',
  'zlib',
  'tcl-tk',
  'libb2',
  'zstd',
  'pkgconf',
];

/** Same rc block as Linux; with Homebrew's pyenv, $PYENV_ROOT/bin does not exist and is skipped. */
const PYENV_RC = [
  'export PYENV_ROOT="$HOME/.pyenv"',
  '[ -d "$PYENV_ROOT/bin" ] && export PATH="$PYENV_ROOT/bin:$PATH"',
  'eval "$(pyenv init -)"',
].join('\n');

/** How many stable 3.x minors back from the newest each choice goes. */
const MINORS_BACK: Record<string, number> = {
  latest: 0,
  'latest-1': 1,
  'latest-2': 2,
};

/**
 * User script: pick the newest patch of the stable CPython 3.x minor `back`
 * minors below the newest one listed by `pyenv install --list`, install it
 * and make it the global version. BSD sed/sort/awk compatible.
 */
function pythonScript(back: number): string {
  const want = back + 1;
  return [
    'export PYENV_ROOT="$HOME/.pyenv"',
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

/** macOS installer of `pyenv` (Homebrew pyenv + build deps); metadata and options in toolchains/pyenv.ts. */
export const pyenvMacos: Installer = {
  async install(ic, choices) {
    const python = choiceString(choices, 'python');
    const addons = choiceList(choices, 'addons');
    const back = MINORS_BACK[python];
    if (python !== 'none' && back === undefined)
      throw new Error(`pyenv: unsupported python choice: ${python}`);
    requireBrew(ic, 'pyenv');

    ic.logger.log('Installing pyenv and its build dependencies (Homebrew)');
    await ic.runner.asUser(
      [
        XCODE_CLT_CHECK,
        brewStep(['pyenv', ...BUILD_DEPS], 'pyenv --version'),
      ].join('\n'),
      'pyenv: install',
    );
    await ic.runner.asUser(macRcBlock('pyenv', PYENV_RC), 'pyenv: shell init');

    if (back !== undefined) {
      ic.logger.log(`Installing Python (${python}) with pyenv`);
      await ic.runner.asUser(pythonScript(back), 'pyenv: python');
    }

    for (const name of addons) {
      if (name !== 'pyenv-virtualenv')
        throw new Error(`pyenv: unknown add-on: ${name}`);
      await tryAddon(ic, `pyenv: add-on ${name}`, () =>
        ic.runner.asUser(
          [
            brewStep(['pyenv-virtualenv'], 'pyenv virtualenv --version'),
            macRcBlock('pyenv-virtualenv', 'eval "$(pyenv virtualenv-init -)"'),
          ].join('\n'),
          `pyenv: ${name}`,
        ),
      );
    }
  },
};
