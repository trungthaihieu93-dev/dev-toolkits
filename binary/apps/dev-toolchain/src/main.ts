import {
  detectPlatform,
  DryRunRunner,
  hasCommand,
  logger,
  PosixRunner,
  resolveContext,
  WindowsRunner,
  type Context,
  type Platform,
} from '@dev-toolchain/core';
import { catalog } from '@dev-toolchain/toolchains';
import type { ClosableRunner } from './cli/install';
import { run } from './cli/program';
import { inquirerPrompts } from './cli/prompts';

/** bash through sudo/runuser on Linux, sudo on macOS, powershell.exe on Windows. */
function createRunner(
  ctx: Context,
  dryRun: boolean,
  platform: Platform,
): ClosableRunner {
  if (dryRun)
    return new DryRunRunner(process.stdout, {
      shell: platform.os === 'windows' ? 'powershell' : 'bash',
    });
  if (platform.os === 'windows') return new WindowsRunner(ctx);
  return new PosixRunner(ctx, { os: platform.os });
}

run(process.argv.slice(2), {
  catalog,
  detectPlatform: () => detectPlatform(),
  tty: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  prompts: inquirerPrompts,
  out: process.stdout,
  err: process.stderr,
  logger,
  resolveContext: (user, dryRun) => resolveContext({ user, dryRun }),
  hasCurl: () => hasCommand('curl'),
  createRunner,
})
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    logger.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
