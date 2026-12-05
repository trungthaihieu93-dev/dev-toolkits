import {
  ContextUsageError,
  USER_ENV,
  dscacheutilPasswd,
  getentPasswd,
  resolveContext,
  type WindowsIdentity,
} from './context';

describe('dscacheutilPasswd (macOS)', () => {
  const out = [
    'name: alice',
    'password: ********',
    'uid: 501',
    'gid: 20',
    'dir: /Users/alice',
    'shell: /bin/zsh',
    'gecos: Alice',
    '',
  ].join('\n');

  it('queries by name or uid and shapes a passwd line', () => {
    const seen: string[][] = [];
    const run = (args: string[]) => (seen.push(args), out);
    expect(dscacheutilPasswd('alice', run)).toBe(
      'alice:x:501:20:Alice:/Users/alice:/bin/zsh',
    );
    expect(dscacheutilPasswd('501', run)).toBe(
      'alice:x:501:20:Alice:/Users/alice:/bin/zsh',
    );
    expect(seen).toEqual([
      ['-q', 'user', '-a', 'name', 'alice'],
      ['-q', 'user', '-a', 'uid', '501'],
    ]);
  });

  it('is undefined for an unknown user or a failing command', () => {
    expect(dscacheutilPasswd('ghost', () => '')).toBeUndefined();
    expect(
      dscacheutilPasswd('ghost', () => {
        throw new Error('boom');
      }),
    ).toBeUndefined();
  });

  it('feeds resolveContext on macOS', () => {
    const run = () => out;
    const ctx = resolveContext({
      os: 'macos',
      getuid: () => 0,
      env: { SUDO_USER: 'alice' },
      getent: (k) => dscacheutilPasswd(k, run),
    });
    expect(ctx).toEqual({ isRoot: true, user: 'alice', home: '/Users/alice' });
  });
});

describe('resolveContext on Windows', () => {
  const info = () => ({ username: 'alice', homedir: 'C:\\Users\\alice' });
  const win = (id: WindowsIdentity, user?: string) =>
    resolveContext({
      os: 'windows',
      user,
      userInfo: info,
      windowsIdentity: () => id,
    });

  it('targets the current account; isRoot means elevated', () => {
    expect(win({ elevated: false, interactiveUser: 'alice' })).toEqual({
      isRoot: false,
      user: 'alice',
      home: 'C:\\Users\\alice',
    });
    expect(win({ elevated: true, interactiveUser: 'PC\\ALICE' }).isRoot).toBe(
      true,
    );
    expect(win({ elevated: true }).isRoot).toBe(true);
  });

  it('refuses an elevated terminal of another account', () => {
    expect(() => win({ elevated: true, interactiveUser: 'PC\\bob' })).toThrow(
      ContextUsageError,
    );
    expect(() => win({ elevated: true, interactiveUser: 'bob' })).toThrow(
      'this elevated terminal runs as alice, but bob is signed in',
    );
    // Not elevated: nothing runs as admin, so another signed-in user is fine.
    expect(win({ elevated: false, interactiveUser: 'bob' }).isRoot).toBe(false);
  });

  it('fails closed when elevated and the signed-in user is unknown', () => {
    expect(() => win({ elevated: true, probeFailed: true })).toThrow(
      'the signed-in user could not be determined',
    );
    // A normal terminal installs only for itself, so the probe does not matter.
    expect(win({ elevated: false, probeFailed: true }).isRoot).toBe(false);
  });

  it('rejects --user', () => {
    expect(() => win({ elevated: false }, 'bob')).toThrow(
      '--user is not supported on Windows',
    );
  });
});

const passwd: Record<string, string> = {
  '1000': 'alice:x:1000:1000:Alice:/home/alice:/bin/bash',
  alice: 'alice:x:1000:1000:Alice:/home/alice:/bin/bash',
  bob: 'bob:x:1001:1001::/srv/bob:/bin/zsh',
  '0': 'root:x:0:0:root:/root:/bin/bash',
  root: 'root:x:0:0:root:/root:/bin/bash',
  nohome: 'nohome:x:1002:1002:::/bin/sh',
};
const getent = (key: string) => passwd[key];

describe('resolveContext', () => {
  it('plain user: targets the current user, home from getent', () => {
    const ctx = resolveContext({
      os: 'linux',
      getuid: () => 1000,
      env: { HOME: '/elsewhere' },
      getent,
    });
    expect(ctx).toEqual({ isRoot: false, user: 'alice', home: '/home/alice' });
  });

  it('sudo with SUDO_USER: targets the invoking user', () => {
    const ctx = resolveContext({
      os: 'linux',
      getuid: () => 0,
      env: { SUDO_USER: 'alice', HOME: '/root' },
      getent,
    });
    expect(ctx).toEqual({ isRoot: true, user: 'alice', home: '/home/alice' });
  });

  it('sudo with --user: --user wins over SUDO_USER', () => {
    const ctx = resolveContext({
      os: 'linux',
      user: 'bob',
      getuid: () => 0,
      env: { SUDO_USER: 'alice' },
      getent,
    });
    expect(ctx).toEqual({ isRoot: true, user: 'bob', home: '/srv/bob' });
  });

  it('root with no target user fails with the bash script message', () => {
    const msg =
      'no non-root target user; run via sudo from your account or pass --user NAME';
    expect(() =>
      resolveContext({ os: 'linux', getuid: () => 0, env: {}, getent }),
    ).toThrow(msg);
    expect(() =>
      resolveContext({
        os: 'linux',
        getuid: () => 0,
        env: { SUDO_USER: 'root' },
        getent,
      }),
    ).toThrow(msg);
    expect(() =>
      resolveContext({
        os: 'linux',
        user: 'root',
        getuid: () => 0,
        env: {},
        getent,
      }),
    ).toThrow(msg);
    expect(() =>
      resolveContext({
        os: 'linux',
        user: '0',
        getuid: () => 0,
        env: {},
        getent,
      }),
    ).toThrow(msg);
  });

  it('rejects --user without root', () => {
    expect(() =>
      resolveContext({
        os: 'linux',
        user: 'bob',
        getuid: () => 1000,
        env: {},
        getent,
      }),
    ).toThrow('--user needs root');
  });

  it('dry run: a non-root caller may preview --user', () => {
    expect(
      resolveContext({
        os: 'linux',
        user: 'bob',
        dryRun: true,
        getuid: () => 1000,
        env: {},
        getent,
      }),
    ).toEqual({ isRoot: false, user: 'bob', home: '/srv/bob' });
    expect(() =>
      resolveContext({
        os: 'linux',
        user: 'ghost',
        dryRun: true,
        getuid: () => 1000,
        env: {},
        getent,
      }),
    ).toThrow('user not found: ghost');
    expect(() =>
      resolveContext({
        os: 'linux',
        user: 'root',
        dryRun: true,
        getuid: () => 1000,
        env: {},
        getent,
      }),
    ).toThrow('no non-root target user');
  });

  it('marks argument-caused failures as ContextUsageError, others not', () => {
    const usage = (opts: Parameters<typeof resolveContext>[0]) => {
      try {
        resolveContext({ os: 'linux', ...opts });
      } catch (error) {
        return error instanceof ContextUsageError;
      }
      throw new Error('expected resolveContext to throw');
    };
    expect(usage({ getuid: () => 0, env: {}, getent })).toBe(true);
    expect(usage({ user: 'bob', getuid: () => 1000, env: {}, getent })).toBe(
      true,
    );
    expect(usage({ user: 'ghost', getuid: () => 0, env: {}, getent })).toBe(
      true,
    );
    expect(
      usage({
        user: 'ghost',
        dryRun: true,
        getuid: () => 1000,
        env: {},
        getent,
      }),
    ).toBe(true);
    expect(usage({ getuid: () => 4242, env: {}, getent })).toBe(false);
    expect(usage({ user: 'nohome', getuid: () => 0, env: {}, getent })).toBe(
      false,
    );
  });

  it('reports unknown users and missing homes', () => {
    expect(() =>
      resolveContext({
        os: 'linux',
        user: 'ghost',
        getuid: () => 0,
        env: {},
        getent,
      }),
    ).toThrow('user not found: ghost');
    expect(() =>
      resolveContext({ os: 'linux', getuid: () => 4242, env: {}, getent }),
    ).toThrow('cannot resolve the current user (uid 4242)');
    expect(() =>
      resolveContext({
        os: 'linux',
        user: 'nohome',
        getuid: () => 0,
        env: {},
        getent,
      }),
    ).toThrow('no home directory for user: nohome');
  });

  it('defaults to the real process uid, env and getent', () => {
    // Resolves the account running the tests; skipped in odd sandboxes without a passwd entry.
    const uid = process.getuid?.();
    if (uid === undefined || uid === 0 || !getentPasswd(String(uid))) return;
    const ctx = resolveContext();
    expect(ctx.isRoot).toBe(false);
    expect(ctx.user).toBeTruthy();
    expect(ctx.home.startsWith('/')).toBe(true);
  });
});

describe('getentPasswd', () => {
  it('returns undefined for an unknown user', () => {
    expect(getentPasswd('no-such-user-dev-toolchain-test')).toBeUndefined();
  });
});

describe('USER_ENV', () => {
  it('matches the bash script prelude', () => {
    expect(USER_ENV).toBe(
      'export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.bun/bin:$PATH"; export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh";',
    );
  });
});
