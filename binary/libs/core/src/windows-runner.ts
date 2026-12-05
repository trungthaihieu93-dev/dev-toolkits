import type { Context } from './context';
import { powershellArgs, windowsScript } from './powershell';
import {
  defaultSpawn,
  execStep,
  sanitizeEnv,
  StepError,
  type Runner,
  type SpawnFn,
} from './runner';

export interface WindowsRunnerOptions {
  spawn?: SpawnFn;
  /** Environment the child processes start from, sanitized; defaults to process.env. */
  env?: NodeJS.ProcessEnv;
}

export const NEEDS_ELEVATION =
  'needs an elevated terminal: rerun from a terminal opened with "Run as administrator"';

/**
 * Runs PowerShell scripts with powershell.exe (Windows PowerShell 5.1) and
 * inherited stdio. Scripts travel base64-encoded (-EncodedCommand) inside the
 * prelude from windowsScript. There is no sudo: root steps run only when the
 * CLI itself is elevated (ctx.isRoot) and are refused otherwise; the CLI
 * checks this before the first step.
 */
export class WindowsRunner implements Runner {
  private readonly spawn: SpawnFn;
  private readonly env: NodeJS.ProcessEnv;

  constructor(
    private readonly ctx: Context,
    opts: WindowsRunnerOptions = {},
  ) {
    this.spawn = opts.spawn ?? defaultSpawn;
    this.env = sanitizeEnv(opts.env ?? process.env, 'win32');
  }

  async asRoot(script: string, label: string): Promise<void> {
    if (!this.ctx.isRoot)
      throw new StepError(label, null, { reason: NEEDS_ELEVATION });
    return this.run(script, label);
  }

  asUser(script: string, label: string): Promise<void> {
    return this.run(script, label);
  }

  private run(script: string, label: string): Promise<void> {
    return execStep(
      this.spawn,
      this.env,
      'powershell.exe',
      powershellArgs(windowsScript(script)),
      label,
    );
  }
}
