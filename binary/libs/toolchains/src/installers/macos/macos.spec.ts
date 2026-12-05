import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogFor } from '../../catalog';
import { defaultsFor, optionsFor } from '../../options';
import type { Choices } from '../../types';
import { ensureBrewScript, prepareMacos, XCODE_CLT_CHECK } from './brew';
import { macosInstallers } from './index';
import { replaceUserProfileBlock } from './profile';
import {
  hasBash,
  macosScriptViolations,
  recordMacos,
  scriptProblems,
} from './testing/macos-harness';

const IDS = [
  'nvm-bun',
  'bun-tools',
  'go',
  'rust',
  'python',
  'pyenv',
  'java',
  'jenv',
  'flutter',
  'android',
  'cpp',
  'docker',
  'claude',
];

/** Every option at its macOS default, every add-on macOS offers selected. */
function allAddons(id: string): Choices {
  const t = catalogFor('macos').find((x) => x.id === id);
  if (!t) throw new Error(id);
  const choices = defaultsFor(t, 'macos');
  const addons = optionsFor(t, 'macos').find((o) => o.key === 'addons');
  if (addons?.kind === 'multi')
    choices['addons'] = addons.choices.map((c) => c.value);
  return choices;
}

describe('macOS catalog', () => {
  it('has an installer for every toolchain, in install order', () => {
    expect(catalogFor('macos').map((t) => t.id)).toEqual(IDS);
    expect(Object.keys(macosInstallers).sort()).toEqual([...IDS].sort());
  });
});

describe('macOS installers with every add-on', () => {
  it.each(IDS)('%s', async (id) => {
    const t = catalogFor('macos').find((x) => x.id === id);
    if (!t) throw new Error(id);
    const runner = recordMacos(
      { install: (ic, c) => t.install(ic, c) },
      allAddons(id),
    );
    await runner.done;
    const { calls } = runner.runner;
    expect(calls.length, id).toBeGreaterThan(0);
    expect(scriptProblems(calls)).toEqual([]);
    // Root is used only to link JDKs into /Library/Java/JavaVirtualMachines.
    for (const c of calls.filter((x) => x.as === 'root'))
      expect(c.script, `${id}: ${c.label}`).toContain(
        '/Library/Java/JavaVirtualMachines',
      );
    expect({ calls, warnings: runner.ic.warnings }).toMatchSnapshot();
  });
});

describe('Homebrew bootstrap', () => {
  it('checks the Command Line Tools and opens their installer when missing', () => {
    expect(XCODE_CLT_CHECK).toContain(
      'if ! xcode-select -p >/dev/null 2>&1; then',
    );
    expect(XCODE_CLT_CHECK).toContain('xcode-select --install');
    expect(XCODE_CLT_CHECK).toContain(
      'finish the Command Line Tools install, then rerun',
    );
  });

  it('without -y: needs a terminal, otherwise prints the manual command', () => {
    const script = ensureBrewScript({ yes: false });
    expect(script).not.toContain('NONINTERACTIVE');
    expect(script).toContain('if [ ! -t 0 ]; then');
    expect(script).toContain(
      'install it with: /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"',
    );
  });

  it('with -y: runs the official installer with NONINTERACTIVE=1', () => {
    const script = ensureBrewScript({ yes: true });
    expect(script).toContain('export NONINTERACTIVE=1');
    expect(script).not.toContain('[ ! -t 0 ]');
  });

  it('loads shellenv right after the install and writes it to the login profiles', () => {
    const script = ensureBrewScript({ yes: true });
    const install = script.indexOf('install.sh');
    const shellenv = script.indexOf('eval "$("$b" shellenv)"');
    expect(install).toBeGreaterThan(0);
    expect(shellenv).toBeGreaterThan(install);
    expect(script).toContain("'# >>> devtools-brew >>>'");
    expect(script).toContain('"$HOME/.zprofile"');
    // The prefix is looked up at run time, never assumed.
    expect(script).not.toMatch(/HOMEBREW_PREFIX=/);
  });

  it('prepareMacos: CLT check, then Homebrew; both pass the macOS checks as user steps', () => {
    const steps = prepareMacos({ yes: false });
    expect(steps.map((s) => s.label)).toEqual([
      'check Xcode Command Line Tools',
      'install or find Homebrew',
    ]);
    expect(
      scriptProblems(
        steps.map((s) => ({ as: 'user', script: s.script, label: s.label })),
      ),
    ).toEqual([]);
  });
});

describe('macosScriptViolations', () => {
  it.each([
    ['mapfile -t a < <(ls)', 'mapfile (bash 4)'],
    ['readarray a', 'readarray (bash 4)'],
    ['declare -A map', 'declare -A (bash 4)'],
    ['echo "${name,,}"', '${x,,} / ${x^^} (bash 4)'],
    ['echo "${name^^}"', '${x,,} / ${x^^} (bash 4)'],
    ['sha256sum -c sums', 'sha256sum (use shasum -a 256)'],
    ['ls | sort -uV | tail -n1', 'sort -V'],
    ['sort -V list', 'sort -V'],
    ["sed -i 's/a/b/' f", "sed -i without a suffix (BSD needs -i '')"],
    ['apt-get install -y x', 'Linux-only tool'],
    ['ls /usr/lib/jvm', 'Linux JDK path'],
  ])('rejects %s', (script, why) => {
    expect(macosScriptViolations(script)).toContain(why);
  });

  it.each([
    "sed -i '' 's/a/b/' f",
    "sed -i.bak 's/a/b/' f",
    "sed -n 's/a/b/p' f | grep -i x",
    'sort -t. -k2,2n -k3,3n',
    'shasum -a 256 -c -s -',
    'echo "${HOMEBREW_PREFIX:-}"',
  ])('accepts %s', (script) => {
    expect(macosScriptViolations(script)).toEqual([]);
  });

  it('flags Homebrew in root steps', () => {
    expect(
      scriptProblems([{ as: 'root', script: 'brew install go', label: 'x' }]),
    ).toEqual(['root x: Homebrew must not run as root']);
    expect(
      scriptProblems([
        { as: 'root', script: 'ls /opt/homebrew/opt', label: 'x' },
      ]),
    ).toEqual([]);
  });
});

describe.skipIf(!hasBash)('replaceUserProfileBlock when executed', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'macos-profile-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const run = (script: string) => {
    const res = spawnSync('bash', ['-c', `set -e; ${script}`], {
      env: { ...process.env, HOME: home },
      encoding: 'utf8',
    });
    expect(res.status, res.stderr).toBe(0);
  };

  it('replaces the old block in place of appending a second one', () => {
    writeFileSync(join(home, '.zprofile'), 'first\n');
    run(replaceUserProfileBlock('java', 'export A=17'));
    run(replaceUserProfileBlock('java', 'export A=21'));
    run(replaceUserProfileBlock('java', 'export A=21'));
    const expected =
      'first\n\n# >>> devtools-java >>>\nexport A=21\n# <<< devtools-java <<<\n';
    expect(readFileSync(join(home, '.zprofile'), 'utf8')).toBe(expected);
    // bash: ~/.profile, because ~/.bash_profile does not exist (and is not created).
    expect(readFileSync(join(home, '.profile'), 'utf8')).toBe(
      expected.replace('first\n', ''),
    );
  });
});
