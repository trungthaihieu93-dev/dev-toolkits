import { wingetInstall } from '@dev-toolchain/core';
import { requireCommand } from './ps';

/** One user step of preparing a Windows machine, with its label. */
export interface WindowsPrepareStep {
  label: string;
  script: string;
}

/**
 * Steps before any toolchain on Windows: winget must exist (the CLI does
 * not bootstrap it) and git is installed per user (flutter, vcpkg, go
 * modules and the jenv-free Java setup all expect it).
 */
export function prepareWindows(): WindowsPrepareStep[] {
  return [
    {
      label: 'check winget',
      script: [
        requireCommand(
          'winget',
          'winget not found: install "App Installer" from the Microsoft Store, then rerun',
        ),
        'Invoke-Native winget --version',
      ].join('\n'),
    },
    {
      label: 'install base packages',
      script: wingetInstall([{ id: 'Git.Git' }]),
    },
  ];
}
