import type {
  Context,
  Logger,
  Os,
  Platform,
  Runner,
} from '@dev-toolchain/core';

/** One selectable value of a select/multi option. */
export interface Choice {
  value: string;
  label: string;
  hint?: string;
  /** Platforms offering this choice; absent = every platform of its toolchain. */
  platforms?: Os[];
}

/** Fields every option kind shares. */
interface OptionBase {
  key: string;
  label: string;
  /** Platforms offering this option; absent = every platform of its toolchain. */
  platforms?: Os[];
}

export interface SelectOption extends OptionBase {
  kind: 'select';
  choices: Choice[];
  default: string;
}

export interface MultiOption extends OptionBase {
  kind: 'multi';
  choices: Choice[];
  /** Pre-checked values; for `addons` these are the recommended add-ons. */
  default: string[];
  /** Minimum number of values the user must keep (default 0). */
  min?: number;
}

export interface ConfirmOption extends OptionBase {
  kind: 'confirm';
  default: boolean;
}

/** A toolchain sub-option. Add-ons are a `multi` option with key `addons`. */
export type Option = SelectOption | MultiOption | ConfirmOption;

export type ChoiceValue = string | string[] | boolean;

/** Resolved option values for one toolchain, keyed by option key. */
export type Choices = Record<string, ChoiceValue>;

/** Read-only system probes used before and during installation. Injectable for tests. */
export interface Probes {
  ctx: Context;
  /** Where the installers run: OS, arch, package manager. */
  platform: Platform;
  /** True if `path` exists (file or directory). */
  exists(path: string): boolean;
  /** Entry names of a directory; [] when it is missing or unreadable. */
  listDir(path: string): string[];
}

export interface InstallContext extends Probes {
  runner: Runner;
  logger: Logger;
  /** `-y/--yes`: accept prompts such as the Android SDK licenses. */
  yes: boolean;
  /** Log a warning and collect it for the end-of-run summary (e.g. a failed add-on). */
  warn(message: string): void;
  /** Warnings collected by `warn`, in order. */
  readonly warnings: string[];
  /** Injectable fetch for version lookups (GitHub API, go.dev, ...). */
  fetch: typeof fetch;
}

/** OS-independent description of a toolchain: what the menus, --opt and docs show. */
export interface ToolchainSpec {
  /** Stable id, identical to install-toolchains.sh. */
  id: string;
  label: string;
  description: string;
  /** Components this one needs; auto-added unless already present (see resolveSelection). */
  requires?: string[];
  /** Add-on value -> component id it selects (e.g. flutter `android-sdk` -> android). */
  addonImplies?: Record<string, string>;
  options: Option[];
}

/** How one OS installs a toolchain. */
export interface Installer {
  install(ic: InstallContext, choices: Choices): Promise<void>;
  /** True when this component is already installed, so `requires` need not add it. */
  isPresent?(probes: Probes): Promise<boolean> | boolean;
  /** Windows: true when these choices need an elevated terminal (checked before any step runs). */
  needsAdmin?(choices: Choices): boolean;
}

/** A toolchain with its per-OS installers; built by defineToolchain. */
export interface Toolchain extends ToolchainSpec {
  installers: Readonly<Partial<Record<Os, Installer>>>;
  /** OSes with an installer, in ALL_OS order. */
  platforms: readonly Os[];
  /** Install with the installer of ic.platform.os; throws when there is none. */
  install(ic: InstallContext, choices: Choices): Promise<void>;
  /** Presence check of the probes' OS; false without one. */
  isPresent(probes: Probes): Promise<boolean>;
  /** Whether these choices need elevation on `os`. */
  needsAdmin(os: Os, choices: Choices): boolean;
}
