import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import type { Context } from './context';
import { USER_ENV } from './context';
import {
  BREW_SHELLENV,
  DryRunRunner,
  PosixRunner,
  ProcessRunner,
  RecordingRunner,
  StepError,
  type SpawnFn,
  rootScript,
  sanitizeEnv,
  userScript,
} from './runner';

const hasBash =
  process.platform !== 'win32' && spawnSync('bash', ['--version']).status === 0;

interface Call {
  command: string;
  args: string[];
  stdio: string;
}

/** Fake spawn: records calls and exits with the code chosen per call. */
function fakeSpawn(exitCode: (call: Call) => number | Error = () => 0) {
  const calls: Call[] = [];
  const spawn: SpawnFn = (command, args, options) => {
    const call = { command, args, stdio: options.stdio };
    calls.push(call);
    const child = new EventEmitter();
    const result = exitCode(call);
    queueMicrotask(() => {
      if (result instanceof Error) child.emit('error', result);
      else child.emit('close', result, null);
    });
    return child;
  };
  return { spawn, calls };
}

const user: Context = { isRoot: false, user: 'alice', home: '/home/alice' };
const root: Context = { isRoot: true, user: 'alice', home: '/home/alice' };

describe('script wrappers', () => {
  it('wrap root and user scripts like the bash script', () => {
    expect(rootScript('echo hi')).toBe(
      'export DEBIAN_FRONTEND=noninteractive; set -e; echo hi',
    );
    expect(userScript('echo hi')).toBe(
      `cd "$HOME"; ${USER_ENV} set -e; echo hi`,
    );
    expect(userScript('echo hi', 'linux')).toBe(userScript('echo hi'));
  });

  it('loads Homebrew shellenv before USER_ENV in macOS user scripts', () => {
    expect(userScript('echo hi', 'macos')).toBe(
      `cd "$HOME"; ${BREW_SHELLENV} ${USER_ENV} set -e; echo hi`,
    );
    expect(BREW_SHELLENV).toBe(
      'for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do if [ -x "$b" ]; then eval "$("$b" shellenv)"; break; fi; done;',
    );
  });

  it.skipIf(!hasBash)(
    'the macOS prelude parses and is a no-op without brew',
    () => {
      const res = spawnSync(
        'bash',
        ['-c', `${userScript('echo "ok:$HOMEBREW_PREFIX"', 'macos')}`],
        {
          encoding: 'utf8',
          env: { ...process.env, HOME: tmpdir(), HOMEBREW_PREFIX: '' },
        },
      );
      expect(res.status, res.stderr).toBe(0);
      // Neither prefix exists on a test machine without Homebrew; on a Mac with it, shellenv sets it.
      expect(res.stdout).toMatch(/^ok:/);
    },
  );
});

describe('ProcessRunner as a normal user', () => {
  afterEach(() => vi.useRealTimers());

  it('runs user steps in a login bash shell', async () => {
    const { spawn, calls } = fakeSpawn();
    await new ProcessRunner(user, { spawn }).asUser('echo hi', 'greet');
    expect(calls).toEqual([
      {
        command: 'bash',
        args: ['-lc', userScript('echo hi')],
        stdio: 'inherit',
      },
    ]);
  });

  it('validates sudo once, then runs root steps through sudo bash -c', async () => {
    const { spawn, calls } = fakeSpawn();
    const runner = new ProcessRunner(user, { spawn });
    await runner.asRoot('apt-get update', 'update');
    await runner.asRoot('true', 'second');
    runner.close();
    expect(calls).toEqual([
      { command: 'sudo', args: ['-v'], stdio: 'inherit' },
      {
        command: 'sudo',
        args: ['bash', '-c', rootScript('apt-get update')],
        stdio: 'inherit',
      },
      {
        command: 'sudo',
        args: ['bash', '-c', rootScript('true')],
        stdio: 'inherit',
      },
    ]);
  });

  it('refreshes the sudo timestamp every 60s until closed', async () => {
    vi.useFakeTimers();
    const { spawn, calls } = fakeSpawn();
    const runner = new ProcessRunner(user, { spawn });
    await runner.asRoot('true', 'step');
    calls.length = 0;
    vi.advanceTimersByTime(60_000);
    expect(calls).toEqual([
      { command: 'sudo', args: ['-n', '-v'], stdio: 'ignore' },
    ]);
    vi.advanceTimersByTime(60_000);
    expect(calls).toHaveLength(2);
    runner.close();
    runner.close();
    vi.advanceTimersByTime(180_000);
    expect(calls).toHaveLength(2);
  });

  it('ignores refresh failures', async () => {
    vi.useFakeTimers();
    let refreshThrows = false;
    const { spawn: base } = fakeSpawn((c) =>
      c.args[0] === '-n' ? new Error('ENOENT') : 0,
    );
    const spawn: SpawnFn = (cmd, args, o) => {
      if (refreshThrows) throw new Error('spawn failed');
      return base(cmd, args, o);
    };
    const runner = new ProcessRunner(user, { spawn });
    await runner.asRoot('true', 'step');
    vi.advanceTimersByTime(60_000);
    await Promise.resolve();
    refreshThrows = true;
    expect(() => vi.advanceTimersByTime(60_000)).not.toThrow();
    runner.close();
  });

  it('fails the step when sudo authentication fails, and retries next time', async () => {
    let sudoOk = false;
    const { spawn, calls } = fakeSpawn((c) =>
      c.args[0] === '-v' && !sudoOk ? 1 : 0,
    );
    const runner = new ProcessRunner(user, { spawn });
    await expect(runner.asRoot('true', 'step')).rejects.toMatchObject({
      label: 'sudo authentication',
      exitCode: 1,
    });
    sudoOk = true;
    await runner.asRoot('true', 'step');
    runner.close();
    expect(calls.map((c) => c.args[0])).toEqual(['-v', '-v', 'bash']);
  });
});

describe('ProcessRunner as root', () => {
  it('runs root steps with plain bash -c, no sudo', async () => {
    const { spawn, calls } = fakeSpawn();
    await new ProcessRunner(root, { spawn }).asRoot('apt-get update', 'update');
    expect(calls).toEqual([
      {
        command: 'bash',
        args: ['-c', rootScript('apt-get update')],
        stdio: 'inherit',
      },
    ]);
  });

  it('runs user steps through runuser with the target env', async () => {
    const { spawn, calls } = fakeSpawn();
    await new ProcessRunner(root, { spawn }).asUser('echo hi', 'greet');
    expect(calls).toEqual([
      {
        command: 'runuser',
        args: [
          '-u',
          'alice',
          '--',
          'env',
          'HOME=/home/alice',
          'USER=alice',
          'LOGNAME=alice',
          'bash',
          '-lc',
          userScript('echo hi'),
        ],
        stdio: 'inherit',
      },
    ]);
  });
});

describe('sanitizeEnv', () => {
  const npxEnv: NodeJS.ProcessEnv = {
    HOME: '/home/alice',
    BUN_INSTALL: '/home/alice/.bun',
    NVM_DIR: '/home/alice/.nvm',
    npm_config_prefix: '/usr/local',
    npm_config_global_prefix: '/usr/local',
    NPM_CONFIG_USERCONFIG: '/home/alice/.npmrc',
    NPM_CONFIG_REGISTRY: 'https://registry.example.test/',
    NPM_CONFIG_CAFILE: '/etc/ssl/corp.pem',
    NPM_CONFIG_PREFIX: '/usr/local',
    NPM_TOKEN: 'secret-token',
    npm_execpath: '/usr/lib/node_modules/npm/bin/npx-cli.js',
    npm_lifecycle_event: 'npx',
    PREFIX: '/usr/local',
    INIT_CWD: '/home/alice/src',
    NODE: '/usr/bin/node',
    NODE_ENV: 'production',
    UNSET: undefined,
    PATH: [
      '/home/alice/src/node_modules/.bin',
      '/home/alice/.npm/_npx/0123abcd/node_modules/.bin',
      '/tmp/bunx-1000-dev-toolchain@latest/node_modules/.bin',
      '/usr/lib/node_modules/npm/node_modules/@npmcli/run-script/lib/node-gyp-bin',
      '/home/alice/.local/bin',
      '/usr/local/bin',
      '/usr/bin',
    ].join(':'),
  };

  it('drops npm-injected variables and package-binary PATH entries', () => {
    expect(sanitizeEnv(npxEnv, 'linux')).toEqual({
      HOME: '/home/alice',
      BUN_INSTALL: '/home/alice/.bun',
      NVM_DIR: '/home/alice/.nvm',
      NODE_ENV: 'production',
      NPM_CONFIG_USERCONFIG: '/home/alice/.npmrc',
      NPM_CONFIG_REGISTRY: 'https://registry.example.test/',
      NPM_CONFIG_CAFILE: '/etc/ssl/corp.pem',
      NPM_TOKEN: 'secret-token',
      PATH: '/home/alice/.local/bin:/usr/local/bin:/usr/bin',
    });
  });

  it('does not mutate its input and keeps a clean env as is', () => {
    const before = { ...npxEnv };
    sanitizeEnv(npxEnv, 'linux');
    expect(npxEnv).toEqual(before);
    const clean = { HOME: '/root', PATH: '/usr/sbin:/usr/bin' };
    expect(sanitizeEnv(clean, 'linux')).toEqual(clean);
  });

  it('is passed to every spawned process, as root and as a user', async () => {
    const envs: NodeJS.ProcessEnv[] = [];
    const { spawn: base } = fakeSpawn();
    const spawn: SpawnFn = (cmd, args, o) => {
      envs.push(o.env);
      return base(cmd, args, o);
    };
    const asRoot = new ProcessRunner(root, { spawn, env: npxEnv });
    await asRoot.asRoot('true', 'r');
    await asRoot.asUser('true', 'u');
    const asUser = new ProcessRunner(user, { spawn, env: npxEnv });
    await asUser.asRoot('true', 'r');
    await asUser.asUser('true', 'u');
    asUser.close();
    // root: bash, runuser; user: sudo -v, sudo bash, bash
    expect(envs).toHaveLength(5);
    for (const env of envs) expect(env).toEqual(sanitizeEnv(npxEnv, 'linux'));
  });

  it('defaults to the sanitized process environment', async () => {
    let env: NodeJS.ProcessEnv | undefined;
    const { spawn: base } = fakeSpawn();
    const spawn: SpawnFn = (cmd, args, o) => {
      env = o.env;
      return base(cmd, args, o);
    };
    await new ProcessRunner(root, { spawn }).asRoot('true', 'r');
    expect(env).toEqual(sanitizeEnv(process.env, 'linux'));
  });
});

describe('ProcessRunner failures', () => {
  it('rejects with StepError carrying label and exit code', async () => {
    const { spawn } = fakeSpawn(() => 3);
    const err = await new ProcessRunner(root, { spawn })
      .asRoot('false', 'install go')
      .catch((e) => e);
    expect(err).toBeInstanceOf(StepError);
    expect(err).toMatchObject({ label: 'install go', exitCode: 3 });
    expect(err.message).toBe('step failed: install go (exit code 3)');
  });

  it('reports spawn errors and signals', async () => {
    const { spawn } = fakeSpawn(() => new Error('spawn runuser ENOENT'));
    await expect(
      new ProcessRunner(root, { spawn }).asUser('x', 'u'),
    ).rejects.toThrow('step failed: u (could not start: spawn runuser ENOENT)');

    const throwing: SpawnFn = () => {
      throw new Error('boom');
    };
    await expect(
      new ProcessRunner(root, { spawn: throwing }).asRoot('x', 'r'),
    ).rejects.toMatchObject({
      exitCode: null,
    });

    const killed: SpawnFn = () => {
      const child = new EventEmitter();
      queueMicrotask(() => child.emit('close', null, 'SIGINT'));
      return child;
    };
    await expect(
      new ProcessRunner(root, { spawn: killed }).asRoot('x', 'r'),
    ).rejects.toThrow('step failed: r (killed by SIGINT)');
  });
});

describe('PosixRunner on macOS', () => {
  it('runs user steps as root through sudo -u (there is no runuser)', async () => {
    const { spawn, calls } = fakeSpawn();
    const mac: Context = { isRoot: true, user: 'alice', home: '/Users/alice' };
    await new PosixRunner(mac, { spawn, os: 'macos' }).asUser('echo hi', 'g');
    expect(calls).toEqual([
      {
        command: 'sudo',
        args: [
          '-u',
          'alice',
          '-H',
          '--',
          'env',
          'HOME=/Users/alice',
          'USER=alice',
          'LOGNAME=alice',
          'bash',
          '-lc',
          userScript('echo hi', 'macos'),
        ],
        stdio: 'inherit',
      },
    ]);
  });

  it('loads Homebrew shellenv in user steps as a normal user; root steps are unchanged', async () => {
    const { spawn, calls } = fakeSpawn();
    const mac: Context = { isRoot: false, user: 'alice', home: '/Users/alice' };
    const runner = new PosixRunner(mac, { spawn, os: 'macos' });
    await runner.asUser('brew --version', 'u');
    await runner.asRoot('echo root', 'r');
    runner.close();
    expect(calls[0]).toEqual({
      command: 'bash',
      args: ['-lc', userScript('brew --version', 'macos')],
      stdio: 'inherit',
    });
    expect(calls[0]?.args[1]).toContain(BREW_SHELLENV);
    expect(calls.at(-1)).toEqual({
      command: 'sudo',
      args: ['bash', '-c', rootScript('echo root')],
      stdio: 'inherit',
    });
  });

  it('Linux user steps never get the Homebrew prelude', async () => {
    const { spawn, calls } = fakeSpawn();
    await new PosixRunner(user, { spawn }).asUser('echo hi', 'g');
    expect(calls[0]?.args[1]).not.toContain('homebrew');
  });
});

describe('StepError', () => {
  it('uses an explicit reason over the exit code', () => {
    expect(new StepError('x', null, { reason: 'needs admin' }).message).toBe(
      'step failed: x (needs admin)',
    );
  });
});

describe('DryRunRunner', () => {
  it('prints a PowerShell header once for Windows scripts', async () => {
    let out = '';
    const runner = new DryRunRunner(
      { write: (s: string) => (out += s) },
      { shell: 'powershell' },
    );
    await runner.asUser('Write-Output 1', 'a');
    await runner.asRoot('Write-Output 2', 'b');
    expect(out.match(/# shell: powershell/g)).toHaveLength(1);
    expect(out.endsWith('[root] b\nWrite-Output 2\n\n')).toBe(true);
  });

  it('prints labelled scripts and runs nothing', async () => {
    let out = '';
    const runner = new DryRunRunner({ write: (s: string) => (out += s) });
    await runner.asRoot('apt-get update\n', 'update apt');
    await runner.asUser('echo hi', 'greet');
    expect(out).toBe(
      '[root] update apt\napt-get update\n\n[user] greet\necho hi\n\n',
    );
  });
});

describe('RecordingRunner', () => {
  it('records calls and fails chosen labels', async () => {
    const runner = new RecordingRunner(new Set(['bad']));
    await runner.asRoot('a', 'one');
    await runner.asUser('b', 'two');
    await expect(runner.asUser('c', 'bad')).rejects.toBeInstanceOf(StepError);
    expect(runner.calls).toEqual([
      { as: 'root', script: 'a', label: 'one' },
      { as: 'user', script: 'b', label: 'two' },
      { as: 'user', script: 'c', label: 'bad' },
    ]);
  });
});
