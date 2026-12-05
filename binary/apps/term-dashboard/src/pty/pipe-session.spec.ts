import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createActivityBus } from '../exec/activity-bus';
import {
  ProcessCommandRunner,
  RecordingCommandRunner,
} from '../exec/command-runner';
import { createSandbox, haveBinaries, until } from '../testing/sandbox';
import {
  CrlfConverter,
  EchoFilter,
  isPowerShellPath,
  LineEditor,
  PIPE_SHELL_ARGS,
  PipeSession,
  type SpawnChild,
} from './pipe-session';

describe('LineEditor', () => {
  it('echoes typing and submits a line on Enter', () => {
    const ed = new LineEditor();
    expect(ed.feed('ls')).toEqual({ echo: 'ls', lines: [], interrupt: false });
    expect(ed.feed(' -a\r')).toEqual({
      echo: ' -a\r\n',
      lines: ['ls -a'],
      interrupt: false,
    });
  });

  it('edits with Backspace and Ctrl+U, and counts CRLF as one Enter', () => {
    const ed = new LineEditor();
    expect(ed.feed('héllo\x7f\x7fp\r\n').lines).toEqual(['hélp']);
    expect(ed.feed('abc\x15x\r')).toEqual({
      echo: `abc${'\b \b'.repeat(3)}x\r\n`,
      lines: ['x'],
      interrupt: false,
    });
    expect(ed.feed('\x7f').echo).toBe(''); // nothing to erase
  });

  it('drops escape sequences, also when split across messages', () => {
    const ed = new LineEditor();
    expect(ed.feed('a\x1b[1;5')).toMatchObject({ echo: 'a' });
    expect(ed.feed('Ab\x1bOAc\x1bxd\t\x01\r').lines).toEqual(['abcd']);
  });

  it('reports Ctrl+C and drops the half-typed line', () => {
    const ed = new LineEditor();
    expect(ed.feed('sleep 9\x03ok\r')).toEqual({
      echo: 'sleep 9^C\r\nok\r\n',
      lines: ['ok'],
      interrupt: true,
    });
  });
});

describe('EchoFilter', () => {
  it("drops PowerShell's copy of a submitted line, across chunks", () => {
    const f = new EchoFilter();
    f.expect('Get-Date\n');
    expect(f.filter('Get-')).toBe('');
    expect(f.filter('Date\nMonday\r\n')).toBe('Monday\r\n');
    expect(f.filter('Get-Date\n')).toBe('Get-Date\n'); // no longer expected
  });

  it('passes output through when it is not the echo', () => {
    const f = new EchoFilter();
    f.expect('dir\n');
    expect(f.filter('Error\r\n')).toBe('Error\r\n');
    expect(f.filter('dir\n')).toBe('dir\n');
  });
});

describe('CrlfConverter', () => {
  it('turns lone LF into CRLF, keeps CRLF, across chunks', () => {
    const c = new CrlfConverter();
    expect(c.convert('a\nb\r')).toBe('a\r\nb\r');
    expect(c.convert('\nc\n')).toBe('\nc\r\n');
  });
});

it('recognises PowerShell executables only', () => {
  expect(
    isPowerShellPath(
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    ),
  ).toBe(true);
  expect(isPowerShellPath('C:\\Program Files\\PowerShell\\7\\pwsh.exe')).toBe(
    true,
  );
  expect(isPowerShellPath('C:\\Windows\\System32\\cmd.exe')).toBe(false);
  expect(isPowerShellPath('/bin/bash')).toBe(false);
});

/** A fake child process: what td writes and what it would print. */
function fakeChild(pid: number) {
  const child = new EventEmitter() as ChildProcessWithoutNullStreams & {
    written: string[];
  };
  const stdin = new PassThrough();
  child.written = [];
  stdin.on('data', (d: Buffer) => child.written.push(d.toString()));
  Object.assign(child, {
    pid,
    stdin,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    signalCode: null,
    kill: () => {
      Object.assign(child, { exitCode: 1 });
      child.emit('exit', 1, null);
      return true;
    },
  });
  setImmediate(() => child.emit('spawn'));
  return child;
}

describe('PipeSession', () => {
  function session() {
    const children: ReturnType<typeof fakeChild>[] = [];
    const spawned: {
      command: string;
      args: readonly string[];
      env: unknown;
    }[] = [];
    const spawnChild: SpawnChild = (command, args, opts) => {
      const child = fakeChild(100 + children.length);
      children.push(child);
      spawned.push({ command, args, env: opts.env });
      return child;
    };
    const runner = new RecordingCommandRunner((argv) => {
      // taskkill ends the tree: the fake child exits.
      const child = children.find((c) => String(c.pid) === argv[4]);
      if (argv[0] === 'taskkill' && child) {
        Object.assign(child, { exitCode: 1 });
        setImmediate(() => child.emit('exit', 1, null));
      }
      return { code: 0 };
    });
    const output: string[] = [];
    const exits: unknown[] = [];
    const s = new PipeSession({
      shell: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      cwd: 'C:\\Users\\u',
      env: { TD_VALUE: "it's $(not run)" },
      runner,
      onData: (d) => output.push(d.toString()),
      onExit: (code, signal) => exits.push([code, signal]),
      spawnChild,
    });
    return { s, children, spawned, runner, output, exits };
  }

  it('starts PowerShell with constant arguments and values in the environment', async () => {
    const { s, spawned } = session();
    expect(await s.ready).toBe(100);
    expect(spawned[0].args).toEqual(PIPE_SHELL_ARGS);
    expect(spawned[0].env).toEqual({ TD_VALUE: "it's $(not run)" });
  });

  it('echoes locally, sends whole lines, and hides the shell echo', async () => {
    const { s, children, output } = session();
    await s.ready;
    s.write(new TextEncoder().encode('Get-Date\r'));
    expect(children[0].written).toEqual(['Get-Date\n']);
    (children[0].stdout as PassThrough).write('Get-Date\nMonday\n');
    await until(() => output.join('').includes('Monday'), 1000, 'output');
    expect(output.join('')).toBe('Get-Date\r\nMonday\r\n');
    await expect(s.resize()).resolves.toBeUndefined();
  });

  it('on Ctrl+C kills the process tree and starts a new PowerShell', async () => {
    const { s, children, runner, output, exits } = session();
    await s.ready;
    s.write('Start-Sleep 300\r');
    s.write('\x03');
    await until(() => children.length === 2, 2000, 'restart');
    expect(runner.commands()).toEqual(['taskkill /T /F /PID 100']);
    expect(output.join('')).toContain('PowerShell restarted');
    expect(exits).toEqual([]);
    expect(s.pid).toBe(101);
    s.write('ok\r');
    expect(children[1].written).toEqual(['ok\n']);
  });

  it('reports the exit when PowerShell ends by itself, and close() is idempotent', async () => {
    const { s, children, exits } = session();
    await s.ready;
    Object.assign(children[0], { exitCode: 0 });
    children[0].emit('exit', 0, null);
    await until(() => exits.length === 1, 1000, 'exit');
    expect(exits).toEqual([[0, null]]);
    expect(s.exited).toBe(true);
    await s.close();
    await s.close();
  });
});

const hasPowerShell =
  process.platform === 'win32' && (await haveBinaries('powershell.exe'));

describe.runIf(hasPowerShell)('PipeSession with Windows PowerShell', () => {
  it('runs a command, reads a value from the environment, and restarts on Ctrl+C', async () => {
    const sbx = await createSandbox('td-pipe-');
    const runner = new ProcessCommandRunner(createActivityBus(), sbx.env);
    let out = '';
    const s = new PipeSession({
      shell: 'powershell.exe',
      cwd: sbx.home,
      env: { ...sbx.env, TD_PIPE_VALUE: "it's $(Get-Date)" },
      runner,
      onData: (d) => (out += d.toString()),
      onExit: () => undefined,
    });
    try {
      const firstPid = await s.ready;
      s.write('Write-Output "v=$env:TD_PIPE_VALUE"\r');
      await until(() => out.includes("v=it's $(Get-Date)"), 20_000, 'value');
      // CRLF only: xterm needs no lone LF.
      expect(out.replace(/\r\n/g, '')).not.toContain('\n');
      s.write('Start-Sleep -Seconds 300\r');
      await new Promise((r) => setTimeout(r, 500));
      s.write('\x03');
      await until(
        () => out.includes('PowerShell restarted'),
        20_000,
        'restart',
      );
      await until(() => s.pid !== firstPid, 20_000, 'new pid');
      s.write('Write-Output after-restart\r');
      await until(
        () => out.includes('after-restart\r\n'),
        20_000,
        'after restart',
      );
    } finally {
      await s.close();
      await sbx.cleanup();
    }
  }, 90_000);
});
