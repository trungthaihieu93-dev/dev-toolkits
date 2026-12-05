import { spawn as nodeSpawn } from 'node:child_process';
import { USER_ENV, type Context } from './context';
import type { Os } from './platform';

/** Executes shell scripts as root or as the target user. */
export interface Runner {
  /** Run `script` as root (elevated on Windows). Resolves on exit 0, rejects with StepError otherwise. */
  asRoot(script: string, label: string): Promise<void>;
  /** Run `script` as the target user in a login shell with USER_ENV loaded. */
  asUser(script: string, label: string): Promise<void>;
}

export class StepError extends Error {
  constructor(
    readonly label: string,
    readonly exitCode: number | null,
    options?: { cause?: unknown; signal?: string | null; reason?: string },
  ) {
    const why = options?.reason
      ? options.reason
      : options?.signal
        ? `killed by ${options.signal}`
        : exitCode === null
          ? `could not start${options?.cause instanceof Error ? `: ${options.cause.message}` : ''}`
          : `exit code ${exitCode}`;
    super(`step failed: ${label} (${why})`, { cause: options?.cause });
    this.name = 'StepError';
  }
}

/** Root scripts: same environment the bash script exported, fail fast. */
export function rootScript(script: string): string {
  return `export DEBIAN_FRONTEND=noninteractive; set -e; ${script}`;
}

/**
 * macOS: put Homebrew on PATH (Apple Silicon or Intel prefix, whichever
 * exists), so steps after the Homebrew bootstrap find brew in the same run.
 * Does nothing while Homebrew is missing.
 */
export const BREW_SHELLENV =
  'for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do if [ -x "$b" ]; then eval "$("$b" shellenv)"; break; fi; done;';

/**
 * User scripts: same wrapping as user_sh in install-toolchains.sh. On macOS
 * Homebrew's shellenv is loaded first, so the USER_ENV directories still win.
 */
export function userScript(
  script: string,
  os: Exclude<Os, 'windows'> = 'linux',
): string {
  const brew = os === 'macos' ? `${BREW_SHELLENV} ` : '';
  return `cd "$HOME"; ${brew}${USER_ENV} set -e; ${script}`;
}

/** Minimal child-process surface the runners need; node's spawn satisfies it. */
export interface SpawnedProcess {
  once(event: 'error', listener: (err: Error) => void): unknown;
  once(
    event: 'close',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
}

export type SpawnFn = (
  command: string,
  args: string[],
  options: { stdio: 'inherit' | 'ignore'; env: NodeJS.ProcessEnv },
) => SpawnedProcess;

export const defaultSpawn: SpawnFn = (cmd, args, o) => nodeSpawn(cmd, args, o);

/** Variables npm/npx set for the processes they launch (besides `npm_*`). */
const NPM_SET_KEYS = new Set([
  'PREFIX',
  'INIT_CWD',
  'NODE',
  // nvm refuses to work while this is set.
  'NPM_CONFIG_PREFIX',
]);

/** PATH entries npm, npx and bunx prepend for package binaries (either slash). */
function isLauncherPath(entry: string): boolean {
  const e = entry.replace(/\\/g, '/');
  return (
    e.includes('/node_modules/.bin') ||
    e.includes('/_npx/') ||
    e.endsWith('/_npx') ||
    // npm's run-script node-gyp shim directory
    e.includes('/@npmcli/run-script/')
  );
}

/**
 * The parent environment minus what npm/npx/bunx injected when they launched
 * the CLI: lowercase `npm_*` variables (a leaked npm_config_prefix makes nvm
 * refuse `nvm use` and points `npm i -g` at the wrong prefix),
 * NPM_CONFIG_PREFIX, PREFIX, INIT_CWD, NODE, and package-binary directories on
 * PATH. Other uppercase NPM_* variables are user configuration (registry, CA
 * file, userconfig, token) and are kept. PATH is split on `;` on Windows,
 * where its key may be spelled `Path`. Pure: never mutates `env`.
 */
export function sanitizeEnv(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const delimiter = platform === 'win32' ? ';' : ':';
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (/^npm_/.test(key) || NPM_SET_KEYS.has(key)) continue;
    const isPath = platform === 'win32' ? /^path$/i.test(key) : key === 'PATH';
    clean[key] = isPath
      ? value
          .split(delimiter)
          .filter((entry) => !isLauncherPath(entry))
          .join(delimiter)
      : value;
  }
  return clean;
}

/** Spawn `command` with inherited stdio; resolve on exit 0, else reject with StepError. */
export function execStep(
  spawn: SpawnFn,
  env: NodeJS.ProcessEnv,
  command: string,
  args: string[],
  label: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let child: SpawnedProcess;
    try {
      child = spawn(command, args, { stdio: 'inherit', env });
    } catch (cause) {
      reject(new StepError(label, null, { cause }));
      return;
    }
    child.once('error', (cause) =>
      reject(new StepError(label, null, { cause })),
    );
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new StepError(label, code, { signal }));
    });
  });
}

export interface PosixRunnerOptions {
  spawn?: SpawnFn;
  /** Environment the child processes start from, sanitized; defaults to process.env. */
  env?: NodeJS.ProcessEnv;
  /** Interval for refreshing the sudo timestamp in non-root mode. */
  sudoRefreshMs?: number;
  /** linux (runuser for user steps as root) or macos (sudo -u); defaults to linux. */
  os?: Exclude<Os, 'windows'>;
}

/**
 * Runs bash scripts for real with inherited stdio on Linux and macOS. As a
 * normal user, root steps go through sudo (prompting on the TTY once); as
 * root, user steps go through runuser (Linux) or `sudo -u` (macOS, which has
 * no runuser). Every child gets sanitizeEnv(env). The CLI never reads or
 * stores a password.
 */
export class PosixRunner implements Runner {
  private readonly spawn: SpawnFn;
  private readonly sudoRefreshMs: number;
  private readonly env: NodeJS.ProcessEnv;
  private readonly os: Exclude<Os, 'windows'>;
  private sudoReady: Promise<void> | undefined;
  private refreshTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly ctx: Context,
    opts: PosixRunnerOptions = {},
  ) {
    this.spawn = opts.spawn ?? defaultSpawn;
    this.sudoRefreshMs = opts.sudoRefreshMs ?? 60_000;
    this.env = sanitizeEnv(opts.env ?? process.env, 'linux');
    this.os = opts.os ?? 'linux';
  }

  async asRoot(script: string, label: string): Promise<void> {
    const wrapped = rootScript(script);
    if (this.ctx.isRoot) return this.exec('bash', ['-c', wrapped], label);
    await this.ensureSudo();
    return this.exec('sudo', ['bash', '-c', wrapped], label);
  }

  asUser(script: string, label: string): Promise<void> {
    const wrapped = userScript(script, this.os);
    if (!this.ctx.isRoot) return this.exec('bash', ['-lc', wrapped], label);
    const { user, home } = this.ctx;
    const env = [
      'env',
      `HOME=${home}`,
      `USER=${user}`,
      `LOGNAME=${user}`,
      'bash',
      '-lc',
      wrapped,
    ];
    return this.os === 'macos'
      ? this.exec('sudo', ['-u', user, '-H', '--', ...env], label)
      : this.exec('runuser', ['-u', user, '--', ...env], label);
  }

  /** Stop the sudo refresh timer. Safe to call more than once. */
  close(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = undefined;
  }

  private ensureSudo(): Promise<void> {
    if (!this.sudoReady) {
      this.sudoReady = this.exec('sudo', ['-v'], 'sudo authentication').then(
        () => {
          this.refreshTimer = setInterval(
            () => this.refreshSudo(),
            this.sudoRefreshMs,
          );
          this.refreshTimer.unref();
        },
      );
      // A failed authentication may be retried on the next root step.
      this.sudoReady.catch(() => {
        this.sudoReady = undefined;
      });
    }
    return this.sudoReady;
  }

  private refreshSudo(): void {
    try {
      // Best effort: a failed refresh surfaces as a prompt or failure on the next sudo step.
      this.spawn('sudo', ['-n', '-v'], {
        stdio: 'ignore',
        env: this.env,
      }).once('error', () => undefined);
    } catch {
      // ignore: see above
    }
  }

  private exec(command: string, args: string[], label: string): Promise<void> {
    return execStep(this.spawn, this.env, command, args, label);
  }
}

/** @deprecated Use PosixRunner; kept until the CLI picks a runner per OS. */
export const ProcessRunner = PosixRunner;
/** @deprecated Use PosixRunnerOptions. */
export type ProcessRunnerOptions = PosixRunnerOptions;

/** Writable sink for dry-run output; process.stdout satisfies it. */
export interface TextSink {
  write(chunk: string): unknown;
}

export interface DryRunRunnerOptions {
  /** Language of the printed scripts; `powershell` prints a header once. */
  shell?: 'bash' | 'powershell';
}

/** Prints each step's script with a [root]/[user] label and executes nothing. */
export class DryRunRunner implements Runner {
  private headerPrinted = false;

  constructor(
    private readonly out: TextSink = process.stdout,
    private readonly opts: DryRunRunnerOptions = {},
  ) {}

  async asRoot(script: string, label: string): Promise<void> {
    this.print('root', script, label);
  }

  async asUser(script: string, label: string): Promise<void> {
    this.print('user', script, label);
  }

  private print(as: 'root' | 'user', script: string, label: string): void {
    if (this.opts.shell === 'powershell' && !this.headerPrinted) {
      this.headerPrinted = true;
      this.out.write(
        '# shell: powershell ([root] = elevated terminal; each step runs in powershell.exe)\n\n',
      );
    }
    this.out.write(`[${as}] ${label}\n${script.replace(/\n+$/, '')}\n\n`);
  }
}

export interface RecordedCall {
  as: 'root' | 'user';
  script: string;
  label: string;
}

/** Test helper: records calls; labels in `failLabels` reject with exit code 1. */
export class RecordingRunner implements Runner {
  readonly calls: RecordedCall[] = [];

  constructor(private readonly failLabels: ReadonlySet<string> = new Set()) {}

  asRoot(script: string, label: string): Promise<void> {
    return this.record({ as: 'root', script, label });
  }

  asUser(script: string, label: string): Promise<void> {
    return this.record({ as: 'user', script, label });
  }

  private async record(call: RecordedCall): Promise<void> {
    this.calls.push(call);
    if (this.failLabels.has(call.label)) throw new StepError(call.label, 1);
  }
}
