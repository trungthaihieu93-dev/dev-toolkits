import type { ToolchainSpec } from '../types';

/**
 * Option keys:
 * - group  confirm add the target user to the `docker` group   (default true)
 * - addons multi   lazydocker | dive | hadolint                (default [lazydocker])
 *   latest GitHub release binaries -> /usr/local/bin (installGithubBinary).
 */
export const docker: ToolchainSpec = {
  id: 'docker',
  label: 'Docker Engine',
  description:
    'Docker Engine with buildx and compose (Linux), Docker Desktop (macOS, Windows)',
  options: [
    {
      key: 'group',
      kind: 'confirm',
      label: 'Add the user to the docker group',
      platforms: ['linux'],
      default: true,
    },
    {
      key: 'addons',
      kind: 'multi',
      label: 'Add-ons',
      choices: [
        { value: 'lazydocker', label: 'lazydocker', hint: 'terminal UI' },
        { value: 'dive', label: 'dive', hint: 'image layer explorer' },
        { value: 'hadolint', label: 'hadolint', hint: 'Dockerfile linter' },
      ],
      default: ['lazydocker'],
    },
  ],
};
