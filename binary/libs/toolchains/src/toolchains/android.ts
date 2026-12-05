import type { ToolchainSpec } from '../types';

/**
 * Option keys:
 * - platforms   select latest | latest-and-previous   (default latest; `platforms;android-N`)
 * - build-tools select latest                         (default latest)
 * - addons      multi  emulator | ndk | cmake         (default []; all via sdkmanager)
 *   emulator = emulator + the newest google_apis system image for this CPU.
 * Licenses need explicit consent and are never accepted silently: install() throws
 * unless `ic.yes` is set. The CLI asks the user interactively and passes yes=true
 * only after they accepted (or when -y/--yes was given).
 */
export const android: ToolchainSpec = {
  id: 'android',
  label: 'Android SDK',
  description:
    'Android SDK: JDK, cmdline-tools, platform-tools, build-tools, platforms',
  options: [
    {
      key: 'platforms',
      kind: 'select',
      label: 'Platforms',
      choices: [
        { value: 'latest', label: 'Latest' },
        { value: 'latest-and-previous', label: 'Latest + previous' },
      ],
      default: 'latest',
    },
    {
      key: 'build-tools',
      kind: 'select',
      label: 'Build tools',
      choices: [{ value: 'latest', label: 'Latest' }],
      default: 'latest',
    },
    {
      key: 'addons',
      kind: 'multi',
      label: 'Add-ons',
      choices: [
        { value: 'emulator', label: 'Emulator + system image' },
        { value: 'ndk', label: 'NDK' },
        { value: 'cmake', label: 'CMake' },
      ],
      default: [],
    },
  ],
};
