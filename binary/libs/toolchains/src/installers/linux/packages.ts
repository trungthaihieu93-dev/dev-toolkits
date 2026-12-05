import {
  pkgFor,
  pkgInstall,
  type PackageManager,
  type PackageMap,
} from '@dev-toolchain/core';
import type { InstallContext } from '../../types';
import { requirePackageManager } from '../shared';

export type LinuxPackageManager = Extract<
  PackageManager,
  'apt' | 'dnf' | 'pacman'
>;

export const LINUX_PMS: readonly LinuxPackageManager[] = [
  'apt',
  'dnf',
  'pacman',
];

/** The Linux package manager, or a clear error before anything runs. */
export function requireLinuxPm(
  ic: InstallContext,
  who: string,
): LinuxPackageManager {
  return requirePackageManager(ic, who, LINUX_PMS) as LinuxPackageManager;
}

/** Root script installing the `pm` names of `map` (apt text unchanged: aptInstall). */
export function linuxInstall(
  pm: LinuxPackageManager,
  map: PackageMap,
  who: string,
): string {
  return pkgInstall(pm, pkgFor(pm, map, who)).script;
}

/** Packages every toolchain may rely on; the apt list is install-toolchains.sh's. */
export const BASE_PACKAGES: Record<LinuxPackageManager, readonly string[]> = {
  apt: ['curl', 'ca-certificates', 'git', 'unzip', 'xz-utils', 'zip'],
  // util-linux: Fedora containers ship util-linux-core, which has no runuser.
  dnf: ['curl', 'ca-certificates', 'git', 'unzip', 'util-linux', 'xz', 'zip'],
  pacman: ['curl', 'ca-certificates', 'git', 'unzip', 'xz', 'zip'],
};

/** One root step of preparing the system, with its label. */
export interface PrepareStep {
  label: string;
  script: string;
}

/**
 * Steps before any toolchain: refresh the package index and install the
 * base packages. apt matches install-toolchains.sh (`apt-get update`). dnf
 * refreshes its metadata on install. Arch does not support partial
 * upgrades, so pacman runs one full `pacman -Syu` (shown in the review).
 */
export function prepareLinux(pm: LinuxPackageManager): PrepareStep[] {
  const base = {
    label: 'install base packages',
    script: pkgInstall(pm, BASE_PACKAGES[pm]).script,
  };
  switch (pm) {
    case 'apt':
      return [{ label: 'apt-get update', script: 'apt-get update -y' }, base];
    case 'dnf':
      return [base];
    case 'pacman':
      return [
        {
          label: 'pacman -Syu (full system upgrade)',
          script: 'pacman -Syu --noconfirm',
        },
        base,
      ];
  }
}
