import {
  aptInstall,
  profileHookFiles,
  shQuote,
  writeProfile,
} from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { InstallContext, Installer } from '../../types';
import { errorMessage, tryAddon } from '../shared';
import {
  linuxInstall,
  requireLinuxPm,
  type LinuxPackageManager,
} from './packages';

/** Used when services.gradle.org cannot be reached or answers with something unusable. */
export const GRADLE_FALLBACK_VERSION = '9.2.0';
const GRADLE_VERSION_URL = 'https://services.gradle.org/versions/current';
const GRADLE_VERSION_RE = /^\d+(\.\d+){1,2}$/;
const GRADLE_HOME = '/opt/gradle';

/**
 * Latest stable Gradle release from services.gradle.org (JSON `{ version, ... }`).
 * Never throws: on any failure it warns and returns GRADLE_FALLBACK_VERSION.
 * The download URLs are built from the validated version, never taken from the response.
 */
export async function latestGradleVersion(ic: InstallContext): Promise<string> {
  let reason: string;
  try {
    const res = await ic.fetch(GRADLE_VERSION_URL, {
      headers: { Accept: 'application/json', 'User-Agent': 'dev-toolchain' },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const body: unknown = await res.json();
      const version =
        body && typeof body === 'object' && 'version' in body
          ? (body as { version: unknown }).version
          : undefined;
      if (typeof version === 'string' && GRADLE_VERSION_RE.test(version))
        return version;
      reason = 'response has no usable version';
    } else {
      reason = `HTTP ${res.status}`;
    }
  } catch (error) {
    reason = errorMessage(error);
  }
  ic.warn(
    `could not resolve the latest Gradle release (${reason}); using ${GRADLE_FALLBACK_VERSION}`,
  );
  return GRADLE_FALLBACK_VERSION;
}

/** Root script: download the Gradle distribution, verify its sha256, unpack to /opt/gradle/gradle-<v>, link `current`. */
export function gradleInstallScript(
  version: string,
  pm: LinuxPackageManager = 'apt',
): string {
  if (!GRADLE_VERSION_RE.test(version))
    throw new Error(`invalid Gradle version: ${JSON.stringify(version)}`);
  const zipUrl = `https://services.gradle.org/distributions/gradle-${version}-bin.zip`;
  const dir = `${GRADLE_HOME}/gradle-${version}`;
  const pathLine = `case ":$PATH:" in *:${GRADLE_HOME}/current/bin:*) ;; *) export PATH="$PATH:${GRADLE_HOME}/current/bin" ;; esac`;
  return [
    linuxInstall(pm, { [pm]: ['curl', 'unzip', 'ca-certificates'] }, 'gradle'),
    '(',
    'set -e',
    'tmp=$(mktemp -d)',
    `trap 'rm -rf "$tmp"' EXIT`,
    `curl -fsSL --retry 3 -o "$tmp/gradle.zip" ${shQuote(zipUrl)}`,
    `expected=$(curl -fsSL --retry 3 ${shQuote(`${zipUrl}.sha256`)} | awk 'NR==1 {print $1}')`,
    `[ -n "$expected" ] || { echo ${shQuote(`no sha256 published for ${zipUrl}`)} >&2; exit 1; }`,
    `printf '%s  %s\\n' "$expected" "$tmp/gradle.zip" | sha256sum -c --quiet -`,
    `install -d ${shQuote(GRADLE_HOME)}`,
    `rm -rf ${shQuote(dir)}`,
    `unzip -q "$tmp/gradle.zip" -d ${shQuote(GRADLE_HOME)}`,
    `[ -x ${shQuote(`${dir}/bin/gradle`)} ] || { echo ${shQuote(`unexpected archive layout: ${dir}/bin/gradle missing`)} >&2; exit 1; }`,
    `ln -sfn ${shQuote(dir)} ${shQuote(`${GRADLE_HOME}/current`)}`,
    ')',
    writeProfile('gradle', pathLine, profileHookFiles(pm)),
    `${GRADLE_HOME}/current/bin/gradle --version`,
  ].join('\n');
}

/** Bash function: print the JDK directory of version $1 (Fedora/Arch/Temurin layouts). */
const JDK_DIR_FN =
  'jdk_dir() { for d in /usr/lib/jvm/java-"$1"-openjdk /usr/lib/jvm/java-"$1"-openjdk-* /usr/lib/jvm/temurin-"$1"-jdk*; do if [ -x "$d/bin/javac" ]; then echo "$d"; return 0; fi; done; return 1; }';

/**
 * Root script for dnf and pacman: install the JDKs, warn per missing JDK,
 * fail only if none got installed. Fedora packages only its newest OpenJDKs;
 * other versions come from Eclipse Temurin through Fedora's
 * adoptium-temurin-java-repository package (its repo is disabled by default).
 */
function otherJdkInstallScript(
  pm: 'dnf' | 'pacman',
  versions: readonly string[],
): string {
  const list = versions.map(shQuote).join(' ');
  const install =
    pm === 'pacman'
      ? [
          linuxInstall(
            pm,
            { pacman: versions.map((v) => `jdk${v}-openjdk`) },
            'java',
          ),
        ]
      : [
          `for v in ${list}; do`,
          '  if ! dnf install -y "java-$v-openjdk-devel"; then',
          `    printf '\\033[1;33m[warn]\\033[0m %s\\n' "java-$v-openjdk-devel is not packaged here; trying Eclipse Temurin $v (Adoptium repo)" >&2`,
          '    if dnf install -y adoptium-temurin-java-repository; then',
          "      files=$(rpm -ql adoptium-temurin-java-repository | grep '\\.repo$' || true)",
          '      repo=$([ -n "$files" ] && sed -n \'s/^\\[\\(.*\\)\\]$/\\1/p\' $files | head -n1)',
          '      if [ -n "$repo" ]; then dnf install -y --enablerepo="$repo" "temurin-$v-jdk" || true; fi',
          '    fi',
          '  fi',
          'done',
        ];
  return [
    ...install,
    JDK_DIR_FN,
    'found=0',
    `for v in ${list}; do`,
    '  if jdk_dir "$v" >/dev/null; then',
    '    found=1',
    '  else',
    `    printf '\\033[1;33m[warn]\\033[0m %s\\n' "JDK $v not installed (not available from this distro?)" >&2`,
    '  fi',
    'done',
    `[ "$found" = 1 ] || { echo 'no JDK could be installed' >&2; exit 1; }`,
    'ls -d /usr/lib/jvm/*/ 2>/dev/null || true',
  ].join('\n');
}

/** Root script: apt-install the JDKs, warn per missing JDK, fail only if none got installed (as the bash script). */
function jdkInstallScript(
  pm: LinuxPackageManager,
  versions: readonly string[],
): string {
  if (pm !== 'apt') return otherJdkInstallScript(pm, versions);
  const list = versions.map(shQuote).join(' ');
  return [
    aptInstall(versions.map((v) => `openjdk-${v}-jdk`)),
    'found=0',
    `for v in ${list}; do`,
    '  if compgen -G "/usr/lib/jvm/java-$v-openjdk-*" >/dev/null; then',
    '    found=1',
    '  else',
    `    printf '\\033[1;33m[warn]\\033[0m %s\\n' "JDK $v not installed (not available from this release's apt repos?)" >&2`,
    '  fi',
    'done',
    `[ "$found" = 1 ] || { echo 'no JDK could be installed' >&2; exit 1; }`,
    'ls -d /usr/lib/jvm/java-*-openjdk-* 2>/dev/null || true',
  ].join('\n');
}

/** Root script: make JDK `v` the default (update-alternatives on Debian/Fedora, archlinux-java on Arch). */
function defaultJdkScript(pm: LinuxPackageManager, v: string): string {
  const missing = `{ echo ${shQuote(`JDK ${v} is not installed; default left unchanged`)} >&2; exit 1; }`;
  if (pm === 'pacman')
    return [
      `[ -d ${shQuote(`/usr/lib/jvm/java-${v}-openjdk`)} ] || ${missing}`,
      `archlinux-java set ${shQuote(`java-${v}-openjdk`)}`,
      'java -version',
    ].join('\n');
  if (pm === 'dnf')
    return [
      `v=${shQuote(v)}`,
      'for tool in java javac; do',
      '  p=$(update-alternatives --display "$tool" 2>/dev/null | awk \'{print $1}\' | grep -E "^/usr/lib/jvm/(java-$v-openjdk|temurin-$v-jdk)[^/]*/bin/$tool\\$" | head -n1 || true)',
      '  if [ -n "$p" ]; then',
      '    update-alternatives --set "$tool" "$p"',
      '  elif [ "$tool" = java ]; then',
      `    ${missing}`,
      '  fi',
      'done',
      'java -version',
    ].join('\n');
  return [
    `d=$(compgen -G ${shQuote(`/usr/lib/jvm/java-${v}-openjdk-*`)} | head -n1 || true)`,
    `[ -n "$d" ] && [ -x "$d/bin/java" ] || { echo ${shQuote(`JDK ${v} is not installed; default left unchanged`)} >&2; exit 1; }`,
    'update-alternatives --set java "$d/bin/java"',
    'if [ -x "$d/bin/javac" ]; then update-alternatives --set javac "$d/bin/javac"; fi',
    'java -version',
  ].join('\n');
}

/** Linux installer of `java`; metadata and options in toolchains/java.ts. */
export const javaLinux: Installer = {
  isPresent: (p) =>
    p
      .listDir('/usr/lib/jvm')
      .some((name) => /^(java-.+-openjdk|temurin-\d+-jdk)/.test(name)),
  async install(ic, choices) {
    const pm = requireLinuxPm(ic, 'java');
    const jdks = [...choiceList(choices, 'jdk')].sort(
      (a, b) => Number(a) - Number(b),
    );
    if (jdks.length === 0) throw new Error('java: select at least one JDK');
    let def = choiceString(choices, 'default');
    const highest = jdks[jdks.length - 1] as string;
    if (!jdks.includes(def)) {
      ic.warn(
        `default JDK ${def} is not among the selected JDKs (${jdks.join(', ')}); using ${highest}`,
      );
      def = highest;
    }
    const addons = choiceList(choices, 'addons');

    ic.logger.log(`Installing OpenJDK ${jdks.join(', ')}`);
    await ic.runner.asRoot(
      jdkInstallScript(pm, jdks),
      `install OpenJDK ${jdks.join(', ')}`,
    );
    await tryAddon(ic, `setting the default JDK to ${def}`, () =>
      ic.runner.asRoot(defaultJdkScript(pm, def), `set default JDK ${def}`),
    );

    if (addons.includes('maven')) {
      await tryAddon(ic, 'java add-on maven', () =>
        ic.runner.asRoot(
          `${linuxInstall(pm, { [pm]: ['maven'] }, 'maven')}\nmvn -version`,
          'install Maven',
        ),
      );
    }
    if (addons.includes('gradle')) {
      await tryAddon(ic, 'java add-on gradle', async () => {
        const version = await latestGradleVersion(ic);
        await ic.runner.asRoot(
          gradleInstallScript(version, pm),
          `install Gradle ${version}`,
        );
      });
    }
  },
};
