import { EventEmitter } from 'node:events';
import type { Context } from './context';
import { PS_PRELUDE } from './powershell';
import { StepError, type SpawnFn } from './runner';
import { NEEDS_ELEVATION, WindowsRunner } from './windows-runner';

interface Call {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

function fakeSpawn(exitCode = 0) {
  const calls: Call[] = [];
  const spawn: SpawnFn = (command, args, options) => {
    calls.push({ command, args, env: options.env });
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('close', exitCode, null));
    return child;
  };
  return { spawn, calls };
}

const decode = (args: string[]) =>
  Buffer.from(args.at(-1) as string, 'base64').toString('utf16le');

const user: Context = {
  isRoot: false,
  user: 'alice',
  home: 'C:\\Users\\alice',
};
const admin: Context = { ...user, isRoot: true };

describe('WindowsRunner', () => {
  it('runs user steps in powershell.exe with the encoded, wrapped script', async () => {
    const { spawn, calls } = fakeSpawn();
    await new WindowsRunner(user, { spawn, env: {} }).asUser(
      'Write-Output hi',
      'greet',
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe('powershell.exe');
    expect(calls[0].args.slice(0, 6)).toEqual([
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
    ]);
    expect(decode(calls[0].args)).toBe(`${PS_PRELUDE}\nWrite-Output hi`);
  });

  it('refuses root steps without elevation and runs nothing', async () => {
    const { spawn, calls } = fakeSpawn();
    const err = await new WindowsRunner(user, { spawn, env: {} })
      .asRoot('Write-Output hi', 'docker: desktop')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StepError);
    expect((err as StepError).message).toBe(
      `step failed: docker: desktop (${NEEDS_ELEVATION})`,
    );
    expect(calls).toEqual([]);
  });

  it('runs root steps directly when elevated', async () => {
    const { spawn, calls } = fakeSpawn();
    await new WindowsRunner(admin, { spawn, env: {} }).asRoot('x', 'r');
    expect(calls.map((c) => c.command)).toEqual(['powershell.exe']);
  });

  it('maps a non-zero exit code to StepError', async () => {
    const { spawn } = fakeSpawn(1);
    await expect(
      new WindowsRunner(user, { spawn, env: {} }).asUser('x', 'step'),
    ).rejects.toThrow('step failed: step (exit code 1)');
  });

  it('sanitizes Path with ; and backslash launcher entries', async () => {
    const { spawn, calls } = fakeSpawn();
    const env = {
      Path: [
        'C:\\proj\\node_modules\\.bin',
        'C:\\Users\\alice\\AppData\\Local\\npm-cache\\_npx\\1a2b\\node_modules\\.bin',
        'C:\\Windows\\System32',
      ].join(';'),
      npm_config_prefix: 'C:\\x',
      USERPROFILE: 'C:\\Users\\alice',
    };
    await new WindowsRunner(user, { spawn, env }).asUser('x', 'u');
    expect(calls[0].env).toEqual({
      Path: 'C:\\Windows\\System32',
      USERPROFILE: 'C:\\Users\\alice',
    });
  });
});
