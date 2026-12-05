import type { Platform } from '@dev-toolchain/core';

/** Platform fixtures for tests: one per package manager. */
export const testPlatforms: Record<
  'apt' | 'dnf' | 'pacman' | 'macos' | 'windows',
  Platform
> = {
  apt: {
    os: 'linux',
    arch: 'amd64',
    pm: 'apt',
    distro: {
      id: 'ubuntu',
      idLike: ['debian'],
      versionId: '24.04',
      codename: 'noble',
    },
  },
  dnf: {
    os: 'linux',
    arch: 'amd64',
    pm: 'dnf',
    distro: { id: 'fedora', idLike: [], versionId: '42' },
  },
  pacman: {
    os: 'linux',
    arch: 'amd64',
    pm: 'pacman',
    distro: { id: 'arch', idLike: [] },
  },
  macos: { os: 'macos', arch: 'arm64', pm: 'brew' },
  windows: { os: 'windows', arch: 'amd64', pm: 'winget' },
};
