import type { Os } from '@dev-toolchain/core';
import { defineToolchain } from './define-toolchain';
import { optionsFor } from './options';
import { linuxInstallers } from './installers/linux';
import { macosInstallers } from './installers/macos';
import { windowsInstallers } from './installers/windows';
import { android } from './toolchains/android';
import { bunTools } from './toolchains/bun-tools';
import { claude } from './toolchains/claude';
import { cpp } from './toolchains/cpp';
import { docker } from './toolchains/docker';
import { flutter } from './toolchains/flutter';
import { go } from './toolchains/go';
import { java } from './toolchains/java';
import { jenv } from './toolchains/jenv';
import { nvmBun } from './toolchains/nvm-bun';
import { pyenv } from './toolchains/pyenv';
import { python } from './toolchains/python';
import { rust } from './toolchains/rust';
import type { Installer, Toolchain, ToolchainSpec } from './types';

/** All toolchain metadata, in install order (same order as install-toolchains.sh). */
const SPECS: readonly ToolchainSpec[] = [
  nvmBun,
  bunTools,
  go,
  rust,
  python,
  pyenv,
  java,
  jenv,
  flutter,
  android,
  cpp,
  docker,
  claude,
];

const REGISTRIES: Record<Os, Readonly<Record<string, Installer>>> = {
  linux: linuxInstallers,
  macos: macosInstallers,
  windows: windowsInstallers,
};

function installersFor(id: string): Partial<Record<Os, Installer>> {
  const result: Partial<Record<Os, Installer>> = {};
  for (const [os, registry] of Object.entries(REGISTRIES) as [
    Os,
    Readonly<Record<string, Installer>>,
  ][]) {
    if (registry[id]) result[os] = registry[id];
  }
  return result;
}

/** All toolchains, in install order, each with its per-OS installers. */
export const catalog: readonly Toolchain[] = SPECS.map((spec) =>
  defineToolchain(spec, installersFor(spec.id)),
);

export function getToolchain(id: string): Toolchain | undefined {
  return catalog.find((t) => t.id === id);
}

/** Toolchains that have an installer for `os`, in install order. */
export function catalogFor(
  os: Os,
  toolchains: readonly Toolchain[] = catalog,
): Toolchain[] {
  return toolchains.filter((t) => t.platforms.includes(os));
}

/**
 * The catalog as `os` offers it: only toolchains with an installer for
 * `os`, each with its options filtered for `os` (optionsFor). Menus, `--opt`
 * validation, selection and the review all work on this view.
 */
export function platformCatalog(
  os: Os,
  toolchains: readonly Toolchain[] = catalog,
): Toolchain[] {
  return catalogFor(os, toolchains).map((t) => ({
    ...t,
    options: optionsFor(t, os),
  }));
}
