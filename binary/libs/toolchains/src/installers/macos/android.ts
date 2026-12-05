import { shQuote, writeUserProfileBlock } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { InstallContext, Installer } from '../../types';
import { LICENSE_ERROR } from '../linux/android';
import { errorMessage, tryAddon } from '../shared';
import { requireBrew } from './brew';
import { ANDROID_SDK_SUBDIR, LINK_ANDROID_SDK } from './flutter';
import { brewStep } from './profile';

/** Used when the cmdline-tools zip name cannot be scraped from developer.android.com (same build as Linux). */
export const CMDLINE_TOOLS_FALLBACK =
  'commandlinetools-mac-11076708_latest.zip';
const STUDIO_URL = 'https://developer.android.com/studio';
const CMDLINE_TOOLS_RE = /commandlinetools-mac-(\d+)_latest\.zip/g;
const ZIP_RE = /^commandlinetools-mac-\d+_latest\.zip$/;

/** JDK for sdkmanager (17 or newer); keg-only, so the scripts point JAVA_HOME at it. */
const SDK_JDK = 'openjdk@17';

/** Newest `commandlinetools-mac-<n>_latest.zip` linked from the Android Studio page; warns and falls back on failure. */
export async function latestCmdlineToolsMac(
  ic: InstallContext,
): Promise<string> {
  let reason: string;
  try {
    const res = await ic.fetch(STUDIO_URL, {
      headers: { 'User-Agent': 'dev-toolchain' },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const builds = [...(await res.text()).matchAll(CMDLINE_TOOLS_RE)].map(
        (m) => Number(m[1]),
      );
      if (builds.length > 0)
        return `commandlinetools-mac-${Math.max(...builds)}_latest.zip`;
      reason = 'no commandlinetools link on the page';
    } else {
      reason = `HTTP ${res.status}`;
    }
  } catch (error) {
    reason = errorMessage(error);
  }
  ic.warn(
    `could not detect the latest Android cmdline-tools (${reason}); using ${CMDLINE_TOOLS_FALLBACK}`,
  );
  return CMDLINE_TOOLS_FALLBACK;
}

/**
 * User-script prelude: SDK location, a JDK for sdkmanager (an explicit
 * JAVA_HOME wins, then Homebrew's openjdk@17, then java_home's pick) and
 * sdkmanager's package list.
 */
const SDK_ENV = [
  `export ANDROID_HOME="$HOME/${ANDROID_SDK_SUBDIR}"`,
  `if [ -z "\${JAVA_HOME:-}" ] && [ -d "\${HOMEBREW_PREFIX:-/nonexistent}/opt/${SDK_JDK}/libexec/openjdk.jdk/Contents/Home" ]; then`,
  `  JAVA_HOME="$HOMEBREW_PREFIX/opt/${SDK_JDK}/libexec/openjdk.jdk/Contents/Home"`,
  'fi',
  'if [ -z "${JAVA_HOME:-}" ]; then JAVA_HOME=$(/usr/libexec/java_home 2>/dev/null || true); fi',
  'export JAVA_HOME',
  'sdkm="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"',
  'list=$("$sdkm" --list 2>/dev/null)',
].join('\n');

/**
 * Numeric orderings instead of `sort -V` (not in older macOS sort):
 * - semver: `name;X.Y.Z` (the name holds no dot) is turned into
 *   `name.X.Y.Z`, sorted on X, Y and Z, then turned back.
 * - api: `system-images;android-N;...` sorted on N, the third `-` field.
 */
const ORDER = {
  semver: "sed 's/;/./' | sort -t. -k2,2n -k3,3n -k4,4n | sed 's/\\./;/'",
  api: 'sort -t- -k3,3n',
} as const;

/**
 * Shell assigning the newest package matching `patternWord` (an already-quoted
 * ERE ending in a space, as in `sdkmanager --list` rows) from $list to
 * `variable`; exits 1 if none.
 */
function newest(
  variable: string,
  patternWord: string,
  order: keyof typeof ORDER,
  what: string,
): string {
  return [
    `${variable}=$(printf '%s\\n' "$list" | grep -oE ${patternWord} | tr -d ' ' | sort -u | ${ORDER[order]} | tail -n 1)`,
    `[ -n "$${variable}" ] || { echo ${shQuote(`could not find ${what} in sdkmanager --list`)} >&2; exit 1; }`,
  ].join('\n');
}

function cmdlineToolsScript(zip: string): string {
  if (!ZIP_RE.test(zip)) throw new Error(`invalid cmdline-tools zip: ${zip}`);
  return [
    '(',
    'set -e',
    `sdk="$HOME/${ANDROID_SDK_SUBDIR}"`,
    'tmp=$(mktemp -d)',
    `trap 'rm -rf "$tmp"' EXIT`,
    `curl -fsSL --retry 3 -o "$tmp/cmdline.zip" ${shQuote(`https://dl.google.com/android/repository/${zip}`)}`,
    'unzip -q "$tmp/cmdline.zip" -d "$tmp"',
    'mkdir -p "$sdk/cmdline-tools"',
    'rm -rf "$sdk/cmdline-tools/latest"',
    'mv "$tmp/cmdline-tools" "$sdk/cmdline-tools/latest"',
    ')',
  ].join('\n');
}

function sdkPackagesScript(previousPlatform: boolean): string {
  const platforms = previousPlatform ? 2 : 1;
  return [
    SDK_ENV,
    'yes | "$sdkm" --licenses >/dev/null || true',
    newest(
      'bt',
      "'build-tools;[0-9]+\\.[0-9]+\\.[0-9]+ '",
      'semver',
      'build-tools',
    ),
    // `platforms;android-35`: sort on the number after the dash. No arrays (bash 3.2).
    `pl=$(printf '%s\\n' "$list" | grep -oE 'platforms;android-[0-9]+ ' | tr -d ' ' | sort -u | sort -t- -k2,2n | tail -n ${platforms})`,
    `[ -n "$pl" ] || { echo 'could not find a platform in sdkmanager --list' >&2; exit 1; }`,
    'set -- $pl',
    'echo "Installing platform-tools $bt $*"',
    'yes | "$sdkm" "platform-tools" "$bt" "$@"',
  ].join('\n');
}

/** Add-on user scripts, each resolving the newest matching sdkmanager package. */
const ADDON_SCRIPTS: Record<string, { label: string; script: string }> = {
  emulator: {
    label: 'install Android emulator + system image',
    script: [
      SDK_ENV,
      'case "$(uname -m)" in arm64|aarch64) abi=arm64-v8a ;; *) abi=x86_64 ;; esac',
      // `system-images;android-35;google_apis;<abi>`: the API level is the third `-` field.
      newest(
        'img',
        '"system-images;android-[0-9]+;google_apis;$abi "',
        'api',
        'a google_apis system image',
      ),
      'echo "Installing emulator $img"',
      'yes | "$sdkm" "emulator" "$img"',
    ].join('\n'),
  },
  ndk: {
    label: 'install Android NDK',
    script: [
      SDK_ENV,
      newest('ndk', "'ndk;[0-9]+\\.[0-9]+\\.[0-9]+ '", 'semver', 'an NDK'),
      'echo "Installing $ndk"',
      'yes | "$sdkm" "$ndk"',
    ].join('\n'),
  },
  cmake: {
    label: 'install Android CMake',
    script: [
      SDK_ENV,
      newest('cm', "'cmake;[0-9]+\\.[0-9]+\\.[0-9]+ '", 'semver', 'CMake'),
      'echo "Installing $cm"',
      'yes | "$sdkm" "$cm"',
    ].join('\n'),
  },
};

/**
 * macOS installer of `android`: the mac cmdline-tools zip in
 * ~/Library/Android/sdk (Android Studio's location), all as the user, with
 * Homebrew's openjdk@17 for sdkmanager. Metadata and options in
 * toolchains/android.ts.
 */
export const androidMacos: Installer = {
  async install(ic, choices) {
    requireBrew(ic, 'android');
    const platforms = choiceString(choices, 'platforms');
    choiceString(choices, 'build-tools'); // only `latest` exists; validated for shape
    const addons = choiceList(choices, 'addons');
    if (!ic.yes) throw new Error(LICENSE_ERROR);
    ic.logger.log(
      'Android SDK licenses accepted (https://developer.android.com/studio/terms)',
    );

    ic.logger.log('Installing JDK');
    await ic.runner.asUser(
      brewStep(
        [SDK_JDK],
        `[ -d "$HOMEBREW_PREFIX/opt/${SDK_JDK}" ] || /usr/libexec/java_home -v 17+ >/dev/null`,
      ),
      'install JDK for the Android SDK',
    );

    const zip = await latestCmdlineToolsMac(ic);
    ic.logger.log(`Downloading ${zip}`);
    await ic.runner.asUser(
      cmdlineToolsScript(zip),
      `install Android cmdline-tools (${zip})`,
    );
    await ic.runner.asUser(
      sdkPackagesScript(platforms === 'latest-and-previous'),
      'install Android SDK packages',
    );
    await ic.runner.asUser(
      writeUserProfileBlock(
        'android',
        [
          `export ANDROID_HOME="$HOME/${ANDROID_SDK_SUBDIR}"`,
          'export ANDROID_SDK_ROOT="$ANDROID_HOME"',
          'case ":$PATH:" in *:"$ANDROID_HOME/platform-tools":*) ;; *) export PATH="$PATH:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools" ;; esac',
        ].join('\n'),
      ),
      'write Android SDK profile',
    );
    await ic.runner.asUser(
      LINK_ANDROID_SDK,
      'link Flutter to the Android SDK if present',
    );

    for (const addon of addons) {
      const step = ADDON_SCRIPTS[addon];
      if (!step) throw new Error(`android: unknown add-on ${addon}`);
      await tryAddon(ic, `android add-on ${addon}`, () =>
        ic.runner.asUser(step.script, step.label),
      );
    }
  },
};
