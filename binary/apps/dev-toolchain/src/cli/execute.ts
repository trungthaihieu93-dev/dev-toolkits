import chalk from 'chalk';
import {
  type Context,
  type Logger,
  type Os,
  type Platform,
  type Runner,
  type TextSink,
} from '@dev-toolchain/core';
import {
  BASE_PACKAGES as LINUX_BASE_PACKAGES,
  createInstallContext,
  prepareLinux,
  prepareMacos,
  prepareWindows,
  type LinuxPackageManager,
  type ChoiceValue,
  type Choices,
  type InstallContextInit,
  type Toolchain,
} from '@dev-toolchain/toolchains';

/** One toolchain ready to install. */
export interface PlannedToolchain {
  toolchain: Toolchain;
  choices: Choices;
  /** Value for InstallContext.yes (Android: true only once the licenses were accepted). */
  yes: boolean;
  /** When set, the toolchain is not run and is reported as failed with this reason. */
  skipReason?: string;
}

export interface ToolchainWarning {
  id: string;
  message: string;
}

export interface ExecutionResult {
  ok: string[];
  failed: string[];
  warnings: ToolchainWarning[];
}

export interface ExecuteDeps {
  runner: Runner;
  ctx: Context;
  platform: Platform;
  logger: Logger;
  fetch?: InstallContextInit['fetch'];
  exists?: InstallContextInit['exists'];
  listDir?: InstallContextInit['listDir'];
}

/** Packages every toolchain may rely on on Debian/Ubuntu; same list as install-toolchains.sh. */
export const BASE_PACKAGES = LINUX_BASE_PACKAGES.apt;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatValue(value: ChoiceValue): string {
  if (Array.isArray(value)) return value.length ? value.join(',') : '-';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return value;
}

/** Review table: one row per toolchain with its chosen options. */
export function renderReview(plan: readonly PlannedToolchain[]): string {
  const idWidth = Math.max(2, ...plan.map((p) => p.toolchain.id.length));
  const lines = [
    chalk.bold(`  ${'id'.padEnd(idWidth)}  choices`),
    ...plan.map(({ toolchain, choices, skipReason }) => {
      const parts = toolchain.options.map((o) => {
        const value = choices[o.key];
        return `${o.key}=${value === undefined ? '-' : formatValue(value)}`;
      });
      const detail = skipReason
        ? chalk.red(`skipped: ${skipReason}`)
        : parts.length
          ? parts.join('  ')
          : chalk.dim('(no options)');
      return `  ${chalk.cyan(toolchain.id.padEnd(idWidth))}  ${detail}`;
    }),
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * Prepare the machine before any toolchain. Linux: refresh the package index
 * and install the base packages (apt as install-toolchains.sh did; without a
 * known package manager only curl is required, and the caller already
 * warned). macOS: Xcode Command Line Tools and Homebrew, as the user.
 * Windows: check winget and install git per user. Throws when a
 * step fails; a failing first step of several says which one.
 */
export async function prepareSystem(
  runner: Runner,
  platform: Platform,
  curl: boolean,
  yes = false,
): Promise<void> {
  if (platform.os === 'windows') {
    for (const step of prepareWindows())
      await runner.asUser(step.script, step.label);
    return;
  }
  if (platform.os === 'macos') {
    // Homebrew runs as the user; -y lets its installer run non-interactively.
    for (const step of prepareMacos({ yes }))
      await runner.asUser(step.script, step.label);
    return;
  }
  const pm = platform.pm;
  if (pm !== 'apt' && pm !== 'dnf' && pm !== 'pacman') {
    if (!curl) throw new Error('curl is required');
    return;
  }
  const steps = prepareLinux(pm as LinuxPackageManager);
  for (const [i, step] of steps.entries()) {
    try {
      await runner.asRoot(step.script, step.label);
    } catch (error) {
      if (i > 0 || steps.length === 1) throw error;
      throw new Error(`${step.label} failed (${errorMessage(error)})`, {
        cause: error,
      });
    }
  }
}

/**
 * Install sequentially. Each toolchain is isolated: an error marks it failed
 * and the next one still runs, like the per-component subshell in the bash script.
 */
export async function executePlan(
  plan: readonly PlannedToolchain[],
  deps: ExecuteDeps,
): Promise<ExecutionResult> {
  const result: ExecutionResult = { ok: [], failed: [], warnings: [] };
  for (const { toolchain, choices, yes, skipReason } of plan) {
    const { id } = toolchain;
    deps.logger.log(`[${id}] ${toolchain.label}`);
    if (skipReason) {
      result.failed.push(id);
      deps.logger.error(`component failed: ${id}: ${skipReason}`);
      continue;
    }
    const ic = createInstallContext({
      runner: deps.runner,
      ctx: deps.ctx,
      platform: deps.platform,
      logger: deps.logger,
      yes,
      fetch: deps.fetch,
      exists: deps.exists,
      listDir: deps.listDir,
    });
    try {
      await toolchain.install(ic, choices);
      result.ok.push(id);
    } catch (error) {
      result.failed.push(id);
      deps.logger.error(`component failed: ${id}: ${errorMessage(error)}`);
    }
    result.warnings.push(...ic.warnings.map((message) => ({ id, message })));
  }
  return result;
}

export const RELOGIN_NOTE =
  'Log out and back in (or open a new shell) so PATH and the docker group take effect.';

/** What to do after the run for PATH and environment changes to apply. */
export function reloginNote(os: Os): string {
  switch (os) {
    case 'linux':
      return RELOGIN_NOTE;
    case 'macos':
      return 'Open a new terminal so PATH changes take effect.';
    case 'windows':
      return 'Open a new terminal so PATH and environment changes take effect.';
  }
}

/** Same layout as the bash script's summary, plus collected add-on warnings. */
export function printSummary(
  result: ExecutionResult,
  logger: Logger,
  out: TextSink,
  os: Os = 'linux',
): void {
  out.write('\n');
  logger.log('Summary');
  if (result.ok.length) out.write(`  ok:       ${result.ok.join(' ')}\n`);
  if (result.failed.length)
    out.write(`  failed:   ${chalk.red(result.failed.join(' '))}\n`);
  if (result.warnings.length) {
    out.write('  warnings:\n');
    for (const w of result.warnings)
      out.write(`    ${chalk.yellow('-')} ${w.id}: ${w.message}\n`);
  }
  out.write(`\n${reloginNote(os)}\n`);
}
