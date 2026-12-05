import { knownArch } from '@dev-toolchain/core';
import { addUserPath, psQuote } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { LICENSE_ERROR, latestCmdlineTools } from '../linux/android';
import { tryAddon } from '../shared';
import { ANDROID_SDK_WIN, LINK_ANDROID_SDK_WIN } from './flutter';
import { expandExpr, installZip, jdkDir, temurinJdk } from './ps';

/** sdkmanager needs JDK 17 or newer; android installs its own Temurin 17. */
const SDK_JDK = '17';

/**
 * Prelude of the sdkmanager steps: SDK root, sdkmanager.bat, JAVA_HOME and
 * a helper that answers its prompts with "y". Native stderr is allowed here:
 * sdkmanager prints progress there.
 */
const SDK_ENV = [
  `$sdk = ${expandExpr(ANDROID_SDK_WIN)}`,
  "$sdkm = Join-Path $sdk 'cmdline-tools\\latest\\bin\\sdkmanager.bat'",
  `$env:JAVA_HOME = ${expandExpr(jdkDir(SDK_JDK))}`,
  "$yes = (1..100 | ForEach-Object { 'y' }) -join [Environment]::NewLine",
  'function Invoke-Sdk { $ErrorActionPreference = \'Continue\'; $yes | & $sdkm "--sdk_root=$sdk" @args; if ($LASTEXITCODE -ne 0) { throw "sdkmanager $args failed with exit code $LASTEXITCODE" } }',
  'function Get-SdkList { $ErrorActionPreference = \'Continue\'; (& $sdkm "--sdk_root=$sdk" --list) -join "`n" }',
  '# Newest package id matching a regex (version-sorted).',
  "function Get-Newest([string]$list, [string]$pattern, [string]$what) { $m = @([regex]::Matches($list, $pattern) | ForEach-Object { $_.Value.Trim() } | Sort-Object -Unique { [version](($_ -split ';')[-1] -replace '[^0-9.]', '') }); if ($m.Count -eq 0) { throw \"could not find $what in sdkmanager --list\" }; $m[-1] }",
].join('\n');

function sdkPackagesScript(previousPlatform: boolean): string {
  const count = previousPlatform ? 2 : 1;
  return [
    SDK_ENV,
    'Invoke-Sdk --licenses | Out-Null',
    '$list = Get-SdkList',
    "$bt = Get-Newest $list 'build-tools;\\d+\\.\\d+\\.\\d+ ' 'build-tools'",
    "$pl = @([regex]::Matches($list, 'platforms;android-\\d+ ') | ForEach-Object { $_.Value.Trim() } | Sort-Object -Unique { [int](($_ -split '-')[-1]) })",
    "if ($pl.Count -eq 0) { throw 'could not find a platform in sdkmanager --list' }",
    `$pl = @($pl | Select-Object -Last ${count})`,
    'Write-Output "Installing platform-tools $bt $($pl -join \' \')"',
    "Invoke-Sdk 'platform-tools' $bt @pl",
  ].join('\n');
}

function addonScript(addon: string, arch: 'amd64' | 'arm64'): string {
  switch (addon) {
    case 'emulator': {
      const abi = arch === 'arm64' ? 'arm64-v8a' : 'x86_64';
      return [
        SDK_ENV,
        '$list = Get-SdkList',
        `$img = Get-Newest $list ${psQuote(`system-images;android-\\d+;google_apis;${abi} `)} 'a google_apis system image'`,
        'Write-Output "Installing emulator $img"',
        "Invoke-Sdk 'emulator' $img",
      ].join('\n');
    }
    case 'ndk':
      return [
        SDK_ENV,
        '$list = Get-SdkList',
        "$ndk = Get-Newest $list 'ndk;\\d+\\.\\d+\\.\\d+ ' 'an NDK'",
        'Write-Output "Installing $ndk"',
        'Invoke-Sdk $ndk',
      ].join('\n');
    case 'cmake':
      return [
        SDK_ENV,
        '$list = Get-SdkList',
        "$cm = Get-Newest $list 'cmake;\\d+\\.\\d+\\.\\d+ ' 'CMake'",
        'Write-Output "Installing $cm"',
        'Invoke-Sdk $cm',
      ].join('\n');
    default:
      throw new Error(`android: unknown add-on: ${addon}`);
  }
}

const ADDON_LABELS: Record<string, string> = {
  emulator: 'install Android emulator + system image',
  ndk: 'install Android NDK',
  cmake: 'install Android CMake',
};

/** Windows installer of `android`; metadata and options in toolchains/android.ts. */
export const androidWindows: Installer = {
  async install(ic, choices) {
    const platforms = choiceString(choices, 'platforms');
    choiceString(choices, 'build-tools'); // only `latest` exists; validated for shape
    const addons = choiceList(choices, 'addons');
    if (!ic.yes) throw new Error(LICENSE_ERROR);
    ic.logger.log(
      'Android SDK licenses accepted (https://developer.android.com/studio/terms)',
    );

    ic.logger.log(`Installing Temurin JDK ${SDK_JDK} for sdkmanager`);
    await ic.runner.asUser(
      temurinJdk(SDK_JDK, knownArch(ic.platform)),
      'install JDK for the Android SDK',
    );

    // Same build number as the Linux zip the download page lists.
    const zip = (await latestCmdlineTools(ic)).replace(
      'commandlinetools-linux-',
      'commandlinetools-win-',
    );
    ic.logger.log(`Downloading ${zip}`);
    await ic.runner.asUser(
      [
        installZip({
          urlExpr: psQuote(`https://dl.google.com/android/repository/${zip}`),
          dest: `${ANDROID_SDK_WIN}\\cmdline-tools\\latest`,
        }),
        `$sdk = ${expandExpr(ANDROID_SDK_WIN)}`,
        "[Environment]::SetEnvironmentVariable('ANDROID_HOME', $sdk, 'User')",
        '$env:ANDROID_HOME = $sdk',
        addUserPath(`${ANDROID_SDK_WIN}\\cmdline-tools\\latest\\bin`),
        addUserPath(`${ANDROID_SDK_WIN}\\platform-tools`),
      ].join('\n'),
      `install Android cmdline-tools (${zip})`,
    );
    await ic.runner.asUser(
      sdkPackagesScript(platforms === 'latest-and-previous'),
      'install Android SDK packages',
    );
    await ic.runner.asUser(
      LINK_ANDROID_SDK_WIN,
      'link Flutter to the Android SDK if present',
    );

    for (const addon of addons) {
      await tryAddon(ic, `android add-on ${addon}`, () =>
        ic.runner.asUser(
          addonScript(addon, knownArch(ic.platform)),
          ADDON_LABELS[addon] ?? `android: ${addon}`,
        ),
      );
    }
  },
};
