import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addUserPath,
  setUserEnv,
  userProfileMarker,
  writeUserProfileBlock,
} from './env';
import {
  powershellArgs,
  powershellHost,
  powershellSyntaxErrors,
  windowsScript,
} from './powershell';

const posixBash =
  process.platform !== 'win32' && spawnSync('bash', ['--version']).status === 0;

describe('writeUserProfileBlock (macOS)', () => {
  const script = writeUserProfileBlock(
    'go',
    'export PATH="$PATH:$HOME/go/bin"',
  );

  it('validates the name', () => {
    expect(() => writeUserProfileBlock('../x', 'x')).toThrow(
      'invalid profile block name',
    );
  });

  it.runIf(posixBash)(
    'writes ~/.zprofile and ~/.profile once, never creating ~/.bash_profile',
    () => {
      const home = mkdtempSync(join(tmpdir(), 'dt-home-'));
      try {
        const run = () =>
          spawnSync('bash', ['-c', script], {
            env: { HOME: home, PATH: process.env['PATH'] },
          });
        expect(run().status).toBe(0);
        expect(run().status).toBe(0);
        const zprofile = readFileSync(join(home, '.zprofile'), 'utf8');
        expect(zprofile.split(userProfileMarker('go')).length).toBe(2);
        expect(zprofile).toContain('export PATH="$PATH:$HOME/go/bin"');
        expect(readFileSync(join(home, '.profile'), 'utf8')).toContain(
          userProfileMarker('go'),
        );
        expect(() => readFileSync(join(home, '.bash_profile'))).toThrow();
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

  it.runIf(posixBash)('uses ~/.bash_profile when it exists', () => {
    const home = mkdtempSync(join(tmpdir(), 'dt-home-'));
    try {
      writeFileSync(join(home, '.bash_profile'), '# mine\n');
      spawnSync('bash', ['-c', script], {
        env: { HOME: home, PATH: process.env['PATH'] },
      });
      expect(readFileSync(join(home, '.bash_profile'), 'utf8')).toContain(
        userProfileMarker('go'),
      );
      expect(() => readFileSync(join(home, '.profile'))).toThrow();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('Windows environment builders', () => {
  it('reject unsafe input', () => {
    expect(() => addUserPath('a;b')).toThrow('invalid PATH entry');
    expect(() => setUserEnv('Path', 'x')).toThrow('invalid variable name');
    expect(() => setUserEnv('A B', 'x')).toThrow('invalid variable name');
  });

  it.runIf(powershellHost())('parse as PowerShell', () => {
    expect(
      powershellSyntaxErrors(addUserPath('%LOCALAPPDATA%\\Programs\\x\\bin')),
    ).toEqual([]);
    expect(powershellSyntaxErrors(setUserEnv('JAVA_HOME', "C:\\it's"))).toEqual(
      [],
    );
  });

  it.runIf(process.platform === 'win32')(
    'addUserPath keeps %VAR% entries unexpanded and adds the directory once',
    () => {
      // A throwaway key under HKCU, never the real Environment key.
      const key = `Software\\DevToolchainTest\\env-${process.pid}-${Date.now()}`;
      const ps = (script: string) =>
        spawnSync('powershell.exe', powershellArgs(windowsScript(script)), {
          encoding: 'utf8',
        });
      try {
        const seed = ps(
          `$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('${key}'); $k.SetValue('Path', '%USERPROFILE%\\bin;C:\\tools', [Microsoft.Win32.RegistryValueKind]::ExpandString); $k.Close()`,
        );
        expect(seed.status, seed.stderr).toBe(0);
        const add = addUserPath('%LOCALAPPDATA%\\dt\\bin', key);
        const first = ps(`${add}\n$env:Path`);
        expect(first.status, first.stderr).toBe(0);
        expect(ps(add).status).toBe(0);
        const read = ps(
          `$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('${key}'); "$($k.GetValueKind('Path'))|$($k.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames))"; $k.Close()`,
        );
        expect(read.stdout.trim()).toBe(
          'ExpandString|%USERPROFILE%\\bin;C:\\tools;%LOCALAPPDATA%\\dt\\bin',
        );
        // The session PATH got the expanded directory.
        expect(first.stdout).toContain(
          `${process.env['LOCALAPPDATA']}\\dt\\bin`,
        );
      } finally {
        ps(
          "[Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('Software\\DevToolchainTest', $false)",
        );
      }
    },
  );
});
