import { shQuote } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { requireBrew } from './brew';
import { brewStep, replaceUserProfileBlock } from './profile';

/** Where macOS's /usr/libexec/java_home and the /usr/bin/java stubs look for JDKs. */
export const JVM_DIR = '/Library/Java/JavaVirtualMachines';

/** Homebrew prefixes (Apple Silicon, Intel); the openjdk@N kegs live in <prefix>/opt. */
const BREW_PREFIXES = ['/opt/homebrew', '/usr/local'];

const VERSION_RE = /^\d+$/;

function warnLine(message: string): string {
  return `printf '\\033[1;33m[warn]\\033[0m %s\\n' ${message} >&2`;
}

/**
 * Root script: symlink each installed keg-only openjdk@N into
 * /Library/Java/JavaVirtualMachines (what the formula's caveats ask for),
 * so java_home and /usr/bin/java find it. Warns per missing JDK and fails
 * only when none is installed. Never runs brew: it only looks at the two
 * Homebrew prefixes.
 */
function linkJdksScript(versions: readonly string[]): string {
  return [
    `install -d ${shQuote(JVM_DIR)}`,
    'found=0',
    `for v in ${versions.map(shQuote).join(' ')}; do`,
    '  src=""',
    `  for p in ${BREW_PREFIXES.join(' ')}; do`,
    '    if [ -d "$p/opt/openjdk@$v/libexec/openjdk.jdk" ]; then src="$p/opt/openjdk@$v/libexec/openjdk.jdk"; break; fi',
    '  done',
    '  if [ -z "$src" ]; then',
    `    ${warnLine('"JDK $v not installed (the openjdk@$v formula is missing)"')}`,
    '    continue',
    '  fi',
    '  found=1',
    `  dst=${shQuote(JVM_DIR)}/"openjdk-$v.jdk"`,
    '  if [ -e "$dst" ] && [ ! -L "$dst" ]; then',
    `    ${warnLine('"$dst exists and is not a symlink; left unchanged"')}`,
    '  else',
    '    ln -sfn "$src" "$dst"',
    '  fi',
    'done',
    `[ "$found" = 1 ] || { echo 'no JDK could be installed' >&2; exit 1; }`,
    `ls -d ${shQuote(JVM_DIR)}/*.jdk 2>/dev/null || true`,
  ].join('\n');
}

/** User script: make JDK `v` the login default through JAVA_HOME (java_home picks it at login). */
function defaultJdkScript(v: string): string {
  const q = shQuote(v);
  const body = `if JH=$(/usr/libexec/java_home -v ${q} 2>/dev/null); then export JAVA_HOME="$JH"; fi`;
  return [
    `/usr/libexec/java_home -v ${q} >/dev/null 2>&1 || { echo ${shQuote(`JDK ${v} is not installed; default left unchanged`)} >&2; exit 1; }`,
    replaceUserProfileBlock('java', body),
    `"$(/usr/libexec/java_home -v ${q})/bin/java" -version`,
  ].join('\n');
}

/**
 * macOS installer of `java`: Homebrew's keg-only openjdk@N formulae,
 * symlinked into /Library/Java/JavaVirtualMachines (the only root step);
 * the default JDK is JAVA_HOME in the login profiles. Maven and Gradle come
 * from Homebrew. Metadata and options in toolchains/java.ts.
 */
export const javaMacos: Installer = {
  isPresent: (p) => p.listDir(JVM_DIR).some((name) => name.endsWith('.jdk')),
  async install(ic, choices) {
    requireBrew(ic, 'java');
    const jdks = [...choiceList(choices, 'jdk')].sort(
      (a, b) => Number(a) - Number(b),
    );
    if (jdks.length === 0) throw new Error('java: select at least one JDK');
    for (const v of jdks)
      if (!VERSION_RE.test(v))
        throw new Error(`java: invalid JDK version: ${v}`);
    let def = choiceString(choices, 'default');
    const highest = jdks[jdks.length - 1] as string;
    if (!jdks.includes(def)) {
      ic.warn(
        `default JDK ${def} is not among the selected JDKs (${jdks.join(', ')}); using ${highest}`,
      );
      def = highest;
    }
    const addons = choiceList(choices, 'addons');

    ic.logger.log(`Installing OpenJDK ${jdks.join(', ')} (Homebrew)`);
    const formulae = jdks.map((v) => `openjdk@${v}`);
    // A missing JDK is reported (and fails only if none is left) by the link step.
    await ic.runner.asUser(
      brewStep(
        formulae,
        `brew list --versions ${formulae.map(shQuote).join(' ')} || true`,
      ),
      `install OpenJDK ${jdks.join(', ')}`,
    );
    await ic.runner.asRoot(
      linkJdksScript(jdks),
      `link OpenJDK ${jdks.join(', ')} into ${JVM_DIR}`,
    );
    await tryAddon(ic, `setting the default JDK to ${def}`, () =>
      ic.runner.asUser(defaultJdkScript(def), `set default JDK ${def}`),
    );

    if (addons.includes('maven')) {
      await tryAddon(ic, 'java add-on maven', () =>
        ic.runner.asUser(brewStep(['maven'], 'mvn -version'), 'install Maven'),
      );
    }
    if (addons.includes('gradle')) {
      await tryAddon(ic, 'java add-on gradle', () =>
        ic.runner.asUser(
          brewStep(['gradle'], 'gradle --version'),
          'install Gradle',
        ),
      );
    }
  },
};
