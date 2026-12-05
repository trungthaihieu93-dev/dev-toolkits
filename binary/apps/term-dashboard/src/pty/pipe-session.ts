import {
  spawn,
  type ChildProcessWithoutNullStreams,
  type SpawnOptionsWithoutStdio,
} from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { CommandRunner } from '../exec/command-runner';
import type { Env } from '../system/environment';
import type { TerminalSession } from './pty-session';

/**
 * Windows has no `script` and td takes no native module (ConPTY), so the
 * Terminal page runs PowerShell on plain pipes. These are its limits, shown
 * in the UI.
 */
export const PIPE_TERMINAL_LIMITS: readonly string[] = [
  'Input is sent a line at a time when you press Enter; Backspace and Ctrl+U edit the line, and there is no tab completion or history (arrow keys).',
  'What you type is shown by td, so a password prompt shows the password.',
  'Full-screen programs (editors, pagers) do not work, and window size changes do not reach programs.',
  'Ctrl+C stops a running command by ending PowerShell and starting a new one: variables and the current folder are lost.',
];

/**
 * PowerShell's own console encoding would mangle non-ASCII output on a pipe.
 * The command is a constant; nothing is interpolated into it.
 */
export const PIPE_SHELL_ARGS: readonly string[] = [
  '-NoLogo',
  '-NoExit',
  '-Command',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
];

/** PowerShell editions the pipe terminal can run. */
export function isPowerShellPath(shell: string): boolean {
  return /(^|[\\/])(powershell|pwsh)(\.exe)?$/i.test(shell);
}

export interface LineEditResult {
  /** Text to show in the terminal (local echo). */
  echo: string;
  /** Lines completed with Enter, without the line break. */
  lines: string[];
  /** Ctrl+C was pressed (after any lines before it). */
  interrupt: boolean;
}

/**
 * The line discipline a pty would provide: printable input is echoed and
 * collected; Enter submits the line; Backspace and Ctrl+U edit it; Ctrl+C
 * interrupts; escape sequences (arrow keys, function keys) and other
 * control characters are dropped. State carries across calls, so a key
 * split over two messages still works.
 */
export class LineEditor {
  private line: string[] = [];
  /** 0: text; 1: after ESC; 2: in a CSI (`ESC [`); 3: after `ESC O`. */
  private escape = 0;
  private lastWasCr = false;

  feed(input: string): LineEditResult {
    const out: LineEditResult = { echo: '', lines: [], interrupt: false };
    for (const c of input) {
      const code = c.codePointAt(0) as number;
      if (this.escape === 1) {
        this.escape = c === '[' ? 2 : c === 'O' ? 3 : 0;
        continue;
      }
      if (this.escape === 2) {
        if (code >= 0x40 && code <= 0x7e) this.escape = 0;
        continue;
      }
      if (this.escape === 3) {
        this.escape = 0;
        continue;
      }
      const wasCr = this.lastWasCr;
      this.lastWasCr = c === '\r';
      if (c === '\x1b') {
        this.escape = 1;
      } else if (c === '\r' || c === '\n') {
        if (c === '\n' && wasCr) continue; // CRLF is one Enter
        out.echo += '\r\n';
        out.lines.push(this.line.join(''));
        this.line = [];
      } else if (c === '\x7f' || c === '\b') {
        if (this.line.length > 0) {
          this.line.pop();
          out.echo += '\b \b';
        }
      } else if (c === '\x15') {
        out.echo += '\b \b'.repeat(this.line.length);
        this.line = [];
      } else if (c === '\x03') {
        out.echo += '^C\r\n';
        this.line = [];
        out.interrupt = true;
        // Input after Ctrl+C in the same message belongs to the new prompt.
      } else if (c === '\t') {
        // No completion on a pipe; a tab would only confuse the echo.
      } else if (code >= 0x20) {
        this.line.push(c);
        out.echo += c;
      }
    }
    return out;
  }

  /** Forget a half-typed line (the shell restarted). */
  reset(): void {
    this.line = [];
    this.escape = 0;
    this.lastWasCr = false;
  }
}

/**
 * PowerShell on a pipe writes each line it reads back to its output. td has
 * already echoed it while it was typed, so the copy is dropped: output that
 * starts with the expected text loses it; anything else ends the
 * expectation and passes through unchanged.
 */
export class EchoFilter {
  private pending = '';

  expect(text: string): void {
    this.pending += text;
  }

  filter(chunk: string): string {
    if (this.pending === '') return chunk;
    let i = 0;
    while (
      i < chunk.length &&
      i < this.pending.length &&
      chunk[i] === this.pending[i]
    ) {
      i++;
    }
    if (i === this.pending.length) {
      this.pending = '';
      return chunk.slice(i);
    }
    if (i === chunk.length) {
      this.pending = this.pending.slice(i); // the rest comes in the next chunk
      return '';
    }
    // Not an echo after all: give back what was held and stop expecting.
    this.pending = '';
    return chunk;
  }

  reset(): void {
    this.pending = '';
  }
}

/** Lone `\n` becomes `\r\n`, so xterm returns to the first column. */
export class CrlfConverter {
  private lastWasCr = false;

  convert(chunk: string): string {
    let out = '';
    for (const c of chunk) {
      out += c === '\n' && !this.lastWasCr ? '\r\n' : c;
      this.lastWasCr = c === '\r';
    }
    return out;
  }
}

export type SpawnChild = (
  command: string,
  args: readonly string[],
  opts: SpawnOptionsWithoutStdio,
) => ChildProcessWithoutNullStreams;

export interface PipeSessionOptions {
  /** powershell.exe or pwsh.exe (absolute path). */
  shell: string;
  cwd: string;
  env: Env;
  runner: CommandRunner;
  onData: (data: Buffer) => void;
  onExit: (code: number | null, signal: string | null) => void;
  /** Injected in tests; defaults to `child_process.spawn`. */
  spawnChild?: SpawnChild;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The Windows terminal: PowerShell on pipes, with td doing what a pty
 * would (see `PIPE_TERMINAL_LIMITS`). Ctrl+C kills PowerShell's whole
 * process tree (`taskkill /T /F`) and starts a new PowerShell. Values reach
 * the shell only through the environment.
 */
export class PipeSession implements TerminalSession {
  private child!: ChildProcessWithoutNullStreams;
  private readonly editor = new LineEditor();
  private readonly echo = new EchoFilter();
  private readonly crlf = new CrlfConverter();
  private readonly input = new TextDecoder('utf-8');
  private closing: Promise<void> | null = null;
  private restarting: Promise<void> | null = null;
  private exitedFlag = false;
  private paused = false;
  readonly ready: Promise<number>;

  constructor(private readonly opts: PipeSessionOptions) {
    this.ready = this.start();
    this.ready.catch(() => undefined);
  }

  get shell(): string {
    return this.opts.shell;
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  get exited(): boolean {
    return this.exitedFlag;
  }

  private start(): Promise<number> {
    const spawnChild = this.opts.spawnChild ?? spawn;
    const child = spawnChild(this.opts.shell, PIPE_SHELL_ARGS, {
      cwd: this.opts.cwd,
      env: { ...this.opts.env },
      windowsHide: true,
    });
    this.child = child;
    this.echo.reset();
    const decoders = {
      stdout: new StringDecoder('utf8'),
      stderr: new StringDecoder('utf8'),
    };
    const emit = (stream: 'stdout' | 'stderr') => (data: Buffer) => {
      if (child !== this.child) return;
      const text = this.crlf.convert(
        this.echo.filter(decoders[stream].write(data)),
      );
      if (text) this.opts.onData(Buffer.from(text, 'utf8'));
    };
    child.stdout.on('data', emit('stdout'));
    child.stderr.on('data', emit('stderr'));
    child.stdin.on('error', () => {
      // EPIPE after PowerShell exited.
    });
    if (this.paused) {
      child.stdout.pause();
      child.stderr.pause();
    }
    child.on('exit', (code, signal) => {
      // A PowerShell replaced after Ctrl+C or ended by close() is not "the
      // shell exited".
      if (child !== this.child || this.restarting || this.exitedFlag) return;
      this.exitedFlag = true;
      void this.close().finally(() => this.opts.onExit(code, signal));
    });
    return new Promise<number>((resolve, reject) => {
      child.once('spawn', () => resolve(child.pid as number));
      child.once('error', (error) => {
        this.opts.onData(
          Buffer.from(
            `\r\ntd: could not start the terminal: ${error.message}\r\n`,
          ),
        );
        if (child === this.child && !this.exitedFlag) {
          this.exitedFlag = true;
          this.opts.onExit(null, null);
        }
        reject(error);
      });
    });
  }

  pause(): void {
    this.paused = true;
    this.child.stdout.pause();
    this.child.stderr.pause();
  }

  resume(): void {
    this.paused = false;
    this.child.stdout.resume();
    this.child.stderr.resume();
  }

  write(data: Uint8Array | string): void {
    if (this.exitedFlag || this.closing) return;
    const text =
      typeof data === 'string'
        ? data
        : this.input.decode(data, { stream: true });
    const result = this.editor.feed(text);
    if (result.echo) this.opts.onData(Buffer.from(result.echo, 'utf8'));
    for (const line of result.lines) {
      this.echo.expect(`${line}\n`);
      if (this.child.stdin.writable) this.child.stdin.write(`${line}\n`);
    }
    if (result.interrupt) void this.interrupt();
  }

  /** No pty, so there is no window size to set. */
  resize(): Promise<void> {
    return Promise.resolve();
  }

  /** Ctrl+C: end the running command (the whole PowerShell tree) and start over. */
  private interrupt(): Promise<void> {
    this.restarting ??= (async () => {
      const old = this.child;
      await this.killTree(old);
      if (this.closing || this.exitedFlag) return;
      this.editor.reset();
      this.opts.onData(
        Buffer.from(
          '\r\ntd: stopped the running command; PowerShell restarted.\r\n',
        ),
      );
      try {
        await this.start();
      } catch {
        // start() reported the failure and ended the session.
      }
    })().finally(() => {
      this.restarting = null;
    });
    return this.restarting;
  }

  private async killTree(child: ChildProcessWithoutNullStreams): Promise<void> {
    if (child.pid === undefined || child.exitCode !== null) return;
    const exited = new Promise<void>((r) => child.once('exit', () => r()));
    await this.opts.runner
      .run(['taskkill', '/T', '/F', '/PID', String(child.pid)], {
        timeoutMs: 10_000,
      })
      .catch(() => undefined);
    await Promise.race([exited, sleep(2000)]);
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill();
      } catch {
        // Already gone.
      }
    }
  }

  /** End PowerShell and everything it started. Idempotent. */
  close(): Promise<void> {
    this.closing ??= (async () => {
      await this.restarting?.catch(() => undefined);
      await this.killTree(this.child);
      this.exitedFlag = true;
    })();
    return this.closing;
  }
}
