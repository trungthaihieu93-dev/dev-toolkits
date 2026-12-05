import { shQuote, writeUserProfileBlock } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { XCODE_CLT_CHECK, requireBrew } from './brew';
import { brewStep, macRcBlock } from './profile';

/** Flutter SDK clone, owned by the user (Flutter's documented macOS location). */
export const FLUTTER_SUBDIR = 'development/flutter';
/** Android SDK, where Android Studio puts it on macOS. */
export const ANDROID_SDK_SUBDIR = 'Library/Android/sdk';

/** Shell words for the two directories, expanded at run time as the user. */
export const FLUTTER_DIR = `"$HOME/${FLUTTER_SUBDIR}"`;
export const ANDROID_SDK_DIR = `"$HOME/${ANDROID_SDK_SUBDIR}"`;

const FLUTTER_REPO = 'https://github.com/flutter/flutter.git';

/** Prefix for user scripts that call the flutter/dart binaries of the SDK. */
export const FLUTTER_ENV = `export PATH="$HOME/${FLUTTER_SUBDIR}/bin:$PATH"`;

/** User script: point Flutter at the Android SDK when both are installed (either order). */
export const LINK_ANDROID_SDK = [
  `if [ -x "$HOME/${FLUTTER_SUBDIR}/bin/flutter" ] && [ -x "$HOME/${ANDROID_SDK_SUBDIR}/cmdline-tools/latest/bin/sdkmanager" ]; then`,
  `  ${FLUTTER_ENV}`,
  `  flutter config --android-sdk ${ANDROID_SDK_DIR}`,
  'fi',
].join('\n');

/** CocoaPods: needed by Flutter plugins for iOS and macOS builds. */
const PREREQUISITES = ['cocoapods'];

const FLUTTER_PROFILE = `case ":$PATH:" in *:"$HOME/${FLUTTER_SUBDIR}/bin":*) ;; *) export PATH="$PATH:$HOME/${FLUTTER_SUBDIR}/bin" ;; esac`;

const PUB_CACHE_PATH =
  'case ":$PATH:" in *:"$HOME/.pub-cache/bin":*) ;; *) export PATH="$PATH:$HOME/.pub-cache/bin" ;; esac';

/**
 * macOS installer of `flutter`: a git clone in ~/development/flutter, as the
 * user (no root step), with CocoaPods from Homebrew. iOS and macOS builds
 * also need the full Xcode, which only the App Store installs: missing
 * Xcode is a warning. Metadata and options in toolchains/flutter.ts.
 */
export const flutterMacos: Installer = {
  async install(ic, choices) {
    requireBrew(ic, 'flutter');
    const channel = choiceString(choices, 'channel');
    const addons = choiceList(choices, 'addons');

    ic.logger.log('Installing Flutter build prerequisites');
    await ic.runner.asUser(
      [XCODE_CLT_CHECK, brewStep(PREREQUISITES, 'pod --version')].join('\n'),
      'install Flutter build prerequisites',
    );
    if (!ic.exists('/Applications/Xcode.app'))
      ic.warn(
        'flutter: Xcode is not installed; install it from the App Store to build iOS and macOS apps',
      );

    if (ic.exists(`${ic.ctx.home}/${FLUTTER_SUBDIR}/.git`)) {
      ic.logger.log(
        `Flutter already present, switching to ${channel} and upgrading`,
      );
      await ic.runner.asUser(
        `${FLUTTER_ENV}\nflutter channel ${shQuote(channel)}\nflutter upgrade`,
        `upgrade Flutter (${channel})`,
      );
    } else {
      ic.logger.log(`Cloning Flutter (${channel}) into ~/${FLUTTER_SUBDIR}`);
      await ic.runner.asUser(
        [
          'mkdir -p "$HOME/development"',
          `git clone -b ${shQuote(channel)} ${FLUTTER_REPO} ${FLUTTER_DIR}`,
        ].join('\n'),
        `clone Flutter (${channel})`,
      );
    }
    await ic.runner.asUser(
      writeUserProfileBlock('flutter', FLUTTER_PROFILE),
      'configure Flutter PATH',
    );
    await ic.runner.asUser(
      `${FLUTTER_ENV}\nflutter precache\nflutter --version`,
      'precache Flutter',
    );
    await ic.runner.asUser(
      LINK_ANDROID_SDK,
      'link Flutter to the Android SDK if present',
    );

    if (addons.includes('web')) {
      await tryAddon(ic, 'flutter add-on web', () =>
        ic.runner.asUser(
          `${FLUTTER_ENV}\nflutter config --enable-web`,
          'enable Flutter web support',
        ),
      );
    }
    if (addons.includes('fvm')) {
      await tryAddon(ic, 'flutter add-on fvm', () =>
        ic.runner.asUser(
          [
            FLUTTER_ENV,
            'dart pub global activate fvm',
            macRcBlock('pub-cache', PUB_CACHE_PATH),
          ].join('\n'),
          'install fvm',
        ),
      );
    }
  },
};
