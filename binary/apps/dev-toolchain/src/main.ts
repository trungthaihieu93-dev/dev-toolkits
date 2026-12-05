import {
  detectPlatform,
  DryRunRunner,
  hasApt,
  hasCommand,
  logger,
  ProcessRunner,
  resolveContext,
} from '@dev-toolchain/core';
import { catalog } from '@dev-toolchain/toolchains';
import { run } from './cli/program';
import { inquirerPrompts } from './cli/prompts';

run(process.argv.slice(2), {
  catalog,
  detectPlatform: () => detectPlatform(),
  tty: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  prompts: inquirerPrompts,
  out: process.stdout,
  err: process.stderr,
  logger,
  resolveContext: (user, dryRun) => resolveContext({ user, dryRun }),
  hasApt: () => hasApt(),
  hasCurl: () => hasCommand('curl'),
  createRunner: (ctx, dryRun) =>
    dryRun ? new DryRunRunner(process.stdout) : new ProcessRunner(ctx),
})
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    logger.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
