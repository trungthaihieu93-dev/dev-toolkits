import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  failureText,
  succeeded,
  type CommandRunner,
} from '../exec/command-runner';
import type { Env } from '../system/environment';
import {
  childPids,
  psTable,
  sessionPids,
  signalSession,
  terminalPids,
  ttyOf,
} from './process-tree';

/**
 * `script` runs this with `$SHELL -c` (Linux) or `/bin/sh -c` (macOS); the
 * shell path travels in the environment and is never interpolated into the
 * command.
 */
export const SCRIPT_COMMAND = 'exec "$TD_SHELL" -il';

/** The platforms with a real pty (`script`); Windows uses `PipeSession`. */
export type PtyPlatform = 'linux' | 'macos';

/**
 * Linux: util-linux `script` under `setpriv --pdeathsig HUP`.
 * macOS: BSD `script -q /dev/null <command...>`, which has no `-c`. macOS
 * `script` exits when its stdin is a socket (as Node's stdio pipes are
 * there), so bash hands it a real pipe fed by `cat` and then becomes
 * `script` with `exec`: the child pid stays `script`'s, and `cat` is in its
 * process group, which `close` ends.
 */
export function ptyArgv(platform: PtyPlatform = 'linux'): string[] {
  if (platform === 'macos') {
    return [
      '/bin/bash',
      '-c',
      'exec script -q /dev/null /bin/sh -c "$1" < <(exec cat)',
      'td-pty',
      SCRIPT_COMMAND,
    ];
  }
  return [
    'setpriv',
    '--pdeathsig',
    'HUP',
    '--',
    'script',
    '-qfec',
    SCRIPT_COMMAND,
    '/dev/null',
  ];
}

export const KILL_GRACE_MS = 2000;
const READY_TIMEOUT_MS = 5000;
const POLL_MS = 20;
const MACOS_POLL_MS = 100;

export const MAX_COLS = 1000;
export const MAX_ROWS = 1000;
/**
 * At most one `stty` per interval while a window is being resized; the last
 * size always wins. Each call shows in the activity history, so a drag must
 * not flood it.
 */
export const RESIZE_INTERVAL_MS = 200;

export interface PtySessionOptions {
  shell: string;
  cwd: string;
  env: Env;
  cols: number;
  rows: number;
  runner: CommandRunner;
  onData: (data: Buffer) => void;
  onExit: (code: number | null, signal: string | null) => void;
  /** Defaults to Linux. */
  platform?: PtyPlatform;
}

/** What PtyManager needs of a terminal session (pty or pipe). */
export interface TerminalSession {
  readonly ready: Promise<number>;
  readonly shell: string;
  /** Pid of the process td spawned (`script` or PowerShell). */
  readonly pid: number | undefined;
  readonly exited: boolean;
  pause(): void;
  resume(): void;
  write(data: Uint8Array | string): void;
  resize(cols: number, rows: number): Promise<void>;
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * An interactive login shell on a real pty, without a native module:
 * `setpriv --pdeathsig HUP -- script -qfec 'exec "$TD_SHELL" -il' /dev/null`.
 *
 * - `detached` puts `script` in its own session; `script` gives the shell a
 *   second session whose id is the shell's pid.
 * - `--pdeathsig HUP` signals `script` if td dies without running cleanups.
 * - Resize runs `stty -F <shell tty> cols C rows R` (at most once per
 *   `RESIZE_INTERVAL_MS`); the kernel then sends SIGWINCH to the foreground
 *   job.
 * - `close()` sends SIGHUP to every process of both sessions (background jobs
 *   included) and SIGKILL to whatever is left after `KILL_GRACE_MS`.
 *
 * On macOS (BSD `script -q /dev/null /bin/sh -c ...`) there is no `/proc`
 * and no `setpriv`: the shell and its tty come from `ps`, resize runs
 * `stty -f`, and `close()` signals `script`'s process group plus everything
 * on the shell's tty. If td dies without its exit handlers, `script` sees
 * its input pipe close and ends, which hangs up the shell.
 */
export class PtySession implements TerminalSession {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly platform: PtyPlatform;
  private shellPid: number | null = null;
  private tty: string | null = null;
  private size: { cols: number; rows: number };
  private resizing: Promise<void> = Promise.resolve();
  /** A resize waiting for the interval to pass; shared by every caller. */
  private scheduledResize: Promise<void> | null = null;
  private lastResizeAt = 0;
  private closing: Promise<void> | null = null;
  private exitedFlag = false;
  private readonly exitPromise: Promise<void>;
  /** Resolves with the shell pid once its tty is known. */
  readonly ready: Promise<number>;

  constructor(private readonly opts: PtySessionOptions) {
    this.size = { cols: opts.cols, rows: opts.rows };
    this.platform = opts.platform ?? 'linux';
    const [cmd, ...args] = ptyArgv(this.platform);
    this.child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: {
        ...opts.env,
        TD_SHELL: opts.shell,
        // `script -c` runs the command with $SHELL; the shell keeps it.
        SHELL: opts.shell,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
      },
      detached: true,
      stdio: 'pipe',
    });
    this.child.stdout.on('data', (d: Buffer) => opts.onData(d));
    this.child.stderr.on('data', (d: Buffer) => opts.onData(d));
    this.child.stdin.on('error', () => {
      // EPIPE after the shell exited.
    });
    this.exitPromise = new Promise((resolve) => {
      let reported = false;
      const report = (code: number | null, signal: string | null) => {
        this.exitedFlag = true;
        if (!reported) {
          reported = true;
          resolve();
          // Background jobs may outlive the shell; end them too.
          void this.close().finally(() => opts.onExit(code, signal));
        }
      };
      this.child.on('exit', (code, signal) => report(code, signal));
      this.child.on('error', (error) => {
        opts.onData(
          Buffer.from(
            `\r\ntd: could not start the terminal: ${error.message}\r\n`,
          ),
        );
        report(null, null);
      });
    });
    this.ready = this.findShell();
    // Callers that never await `ready` must not see an unhandled rejection.
    this.ready.catch(() => undefined);
  }

  get shell(): string {
    return this.opts.shell;
  }

  /** Pid of `script` (the session leader of the outer session). */
  get pid(): number | undefined {
    return this.child.pid;
  }

  /** Session id of the shell (= the shell's pid), once known. */
  get sid(): number | null {
    return this.shellPid;
  }

  get exited(): boolean {
    return this.exitedFlag;
  }

  /** The shell `script` started and its tty, or null while it is not up. */
  private async probeShell(
    pid: number,
  ): Promise<{ pid: number; tty: string } | null> {
    if (this.platform === 'macos') {
      const shell = (await psTable(this.opts.runner)).find(
        (r) => r.ppid === pid && r.tty !== null,
      );
      return shell ? { pid: shell.pid, tty: shell.tty as string } : null;
    }
    for (const child of await childPids(pid)) {
      const tty = await ttyOf(child);
      if (tty) return { pid: child, tty };
    }
    return null;
  }

  private async findShell(): Promise<number> {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    // `ps` is a process (and an activity entry) per poll on macOS.
    const poll = this.platform === 'macos' ? MACOS_POLL_MS : POLL_MS;
    while (Date.now() < deadline && !this.exitedFlag && this.closing === null) {
      const pid = this.child.pid;
      const found = pid === undefined ? null : await this.probeShell(pid);
      if (found) {
        this.shellPid = found.pid;
        this.tty = found.tty;
        await this.applySize();
        return found.pid;
      }
      await sleep(poll);
    }
    throw new Error('the terminal shell did not start');
  }

  /** Stop reading the terminal's output (backpressure). */
  pause(): void {
    this.child.stdout.pause();
    this.child.stderr.pause();
  }

  resume(): void {
    this.child.stdout.resume();
    this.child.stderr.resume();
  }

  write(data: Uint8Array | string): void {
    if (!this.exitedFlag && this.child.stdin.writable)
      this.child.stdin.write(data);
  }

  /**
   * Apply a new size. Calls are serialised and rate-limited; every caller's
   * promise settles once the latest size is applied.
   */
  resize(cols: number, rows: number): Promise<void> {
    if (
      !Number.isInteger(cols) ||
      !Number.isInteger(rows) ||
      cols < 1 ||
      rows < 1 ||
      cols > MAX_COLS ||
      rows > MAX_ROWS
    ) {
      return Promise.reject(new Error('invalid terminal size'));
    }
    this.size = { cols, rows };
    if (this.tty === null) return Promise.resolve(); // applied once ready
    this.scheduledResize ??= (async () => {
      // Always yields once, so `scheduledResize` is set before it is cleared.
      await sleep(
        Math.max(0, this.lastResizeAt + RESIZE_INTERVAL_MS - Date.now()),
      );
      this.scheduledResize = null;
      this.lastResizeAt = Date.now();
      this.resizing = this.resizing
        .catch(() => undefined)
        .then(() => this.applySize());
      return this.resizing;
    })();
    return this.scheduledResize;
  }

  private applied: { cols: number; rows: number } | null = null;

  private async applySize(): Promise<void> {
    const { cols, rows } = this.size;
    if (this.tty === null || this.exitedFlag) return;
    if (
      this.applied &&
      this.applied.cols === cols &&
      this.applied.rows === rows
    )
      return;
    const argv = [
      'stty',
      // GNU stty names the device with -F, BSD stty with -f.
      this.platform === 'macos' ? '-f' : '-F',
      this.tty,
      'cols',
      String(cols),
      'rows',
      String(rows),
    ];
    const r = await this.opts.runner.run(argv, { timeoutMs: 5000 });
    if (!succeeded(r)) {
      // The tty disappears when the shell exits mid-resize; nothing to fix.
      if (!this.exitedFlag) throw new Error(failureText(argv, r));
      return;
    }
    this.applied = { cols, rows };
  }

  /** End the shell and everything it started. Idempotent. */
  close(): Promise<void> {
    this.closing ??= this.terminate();
    return this.closing;
  }

  private async terminate(): Promise<void> {
    if (this.platform === 'macos') {
      await this.terminateByTty();
    } else {
      await this.terminateSessions();
    }
    if (!this.exitedFlag) {
      try {
        this.child.kill('SIGKILL');
      } catch {
        // Already gone.
      }
      await Promise.race([this.exitPromise, sleep(1000)]);
    }
  }

  /** macOS: SIGHUP, then SIGKILL, to `script`'s group and the shell's tty. */
  private async terminateByTty(): Promise<void> {
    const scriptPid = this.child.pid;
    if (scriptPid === undefined) return;
    const left = async () => {
      const rows = await psTable(this.opts.runner);
      const own = rows.find((r) => r.pid === process.pid);
      return terminalPids(rows, scriptPid, this.tty, {
        pid: process.pid,
        pgid: own?.pgid ?? null,
      });
    };
    const signalAll = (pids: number[], signal: NodeJS.Signals) => {
      for (const pid of pids) {
        try {
          process.kill(pid, signal);
        } catch {
          // Already gone.
        }
      }
    };
    signalAll(await left(), 'SIGHUP');
    const deadline = Date.now() + KILL_GRACE_MS;
    let remaining = await left();
    while (remaining.length > 0 && Date.now() < deadline) {
      await sleep(100);
      remaining = await left();
    }
    signalAll(remaining, 'SIGKILL');
  }

  /** Linux: SIGHUP, then SIGKILL, to every process of both sessions. */
  private async terminateSessions(): Promise<void> {
    const sessions = [this.shellPid, this.child.pid].filter(
      (s): s is number => typeof s === 'number',
    );
    for (const sid of sessions) await signalSession(sid, 'SIGHUP');
    const deadline = Date.now() + KILL_GRACE_MS;
    while (Date.now() < deadline) {
      const left = (await Promise.all(sessions.map(sessionPids))).flat();
      if (left.length === 0) break;
      await sleep(50);
    }
    for (const sid of sessions) await signalSession(sid, 'SIGKILL');
  }
}
