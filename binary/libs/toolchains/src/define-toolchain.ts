import { ALL_OS, type Os } from '@dev-toolchain/core';
import type {
  Choices,
  InstallContext,
  Installer,
  Probes,
  Toolchain,
  ToolchainSpec,
} from './types';

/** Error for a toolchain or choice the current OS does not offer. */
export function unsupportedOn(id: string, os: Os): Error {
  return new Error(`${id} is not available on ${os}`);
}

/**
 * Combine a toolchain's metadata with its per-OS installers. `platforms` is
 * derived from the installers, so it can never drift from what can run.
 */
export function defineToolchain(
  spec: ToolchainSpec,
  installers: Partial<Record<Os, Installer>>,
): Toolchain {
  const platforms = ALL_OS.filter((os) => installers[os]);
  return {
    ...spec,
    installers,
    platforms,
    async install(ic: InstallContext, choices: Choices): Promise<void> {
      const installer = installers[ic.platform.os];
      if (!installer) throw unsupportedOn(spec.id, ic.platform.os);
      await installer.install(ic, choices);
    },
    async isPresent(probes: Probes): Promise<boolean> {
      const check = installers[probes.platform.os]?.isPresent;
      return check ? (await check(probes)) === true : false;
    },
    needsAdmin(os: Os, choices: Choices): boolean {
      return installers[os]?.needsAdmin?.(choices) ?? false;
    },
  };
}
