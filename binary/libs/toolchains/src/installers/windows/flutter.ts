import { addUserPath, psQuote } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { expandExpr, requireCommand } from './ps';

/**
 * Flutter's documented Windows location: a path without spaces (user
 * profiles often contain one) that a normal user may create.
 */
export const FLUTTER_DIR_WIN = '%SystemDrive%\\src\\flutter';
/** Android Studio's default SDK location; android installs there too. */
export const ANDROID_SDK_WIN = '%LOCALAPPDATA%\\Android\\Sdk';
const FLUTTER_REPO = 'https://github.com/flutter/flutter.git';

/** Point Flutter at the Android SDK when both are installed (either order). */
export const LINK_ANDROID_SDK_WIN = [
  `$sdk = ${expandExpr(ANDROID_SDK_WIN)}`,
  `if ((Get-Command flutter -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath (Join-Path $sdk 'cmdline-tools\\latest\\bin\\sdkmanager.bat'))) { Invoke-Native flutter config --android-sdk $sdk }`,
].join('\n');

function cloneScript(channel: string): string {
  const ch = psQuote(channel);
  return [
    requireCommand(
      'git',
      'flutter needs git (installed with the base packages)',
    ),
    `$dir = ${expandExpr(FLUTTER_DIR_WIN)}`,
    "if (Test-Path -LiteralPath (Join-Path $dir '.git')) {",
    `  Invoke-Native git -C $dir fetch origin ${ch}`,
    `  Invoke-Native git -C $dir checkout ${ch}`,
    `  Invoke-Native git -C $dir pull --ff-only origin ${ch}`,
    '} else {',
    '  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dir) | Out-Null',
    `  Invoke-Native git clone -b ${ch} ${psQuote(FLUTTER_REPO)} $dir`,
    '}',
    addUserPath(`${FLUTTER_DIR_WIN}\\bin`),
    'Invoke-Native flutter precache',
    'Invoke-Native flutter --version',
  ].join('\n');
}

/** Windows installer of `flutter`; metadata and options in toolchains/flutter.ts. */
export const flutterWindows: Installer = {
  async install(ic, choices) {
    const channel = choiceString(choices, 'channel');
    const addons = choiceList(choices, 'addons');

    ic.logger.log(`Installing Flutter (${channel})`);
    await ic.runner.asUser(cloneScript(channel), `clone Flutter (${channel})`);

    // android-sdk selects the android component (addonImplies); link it either way.
    await ic.runner.asUser(
      LINK_ANDROID_SDK_WIN,
      'link Flutter to the Android SDK if present',
    );
    if (addons.includes('web')) {
      await tryAddon(ic, 'flutter add-on web', () =>
        ic.runner.asUser(
          'Invoke-Native flutter config --enable-web',
          'enable Flutter web',
        ),
      );
    }
    if (addons.includes('fvm')) {
      await tryAddon(ic, 'flutter add-on fvm', () =>
        ic.runner.asUser(
          [
            'Invoke-Native dart pub global activate fvm',
            addUserPath('%LOCALAPPDATA%\\Pub\\Cache\\bin'),
            'Invoke-Native fvm --version',
          ].join('\n'),
          'install fvm',
        ),
      );
    }
  },
};
