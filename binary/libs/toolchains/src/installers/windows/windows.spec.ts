import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  powershellArgs,
  powershellHost,
  powershellSyntaxErrors,
  psQuote,
  RecordingRunner,
  windowsScript,
  type Logger,
} from '@dev-toolchain/core';
import { catalogFor, getToolchain } from '../../catalog';
import { createInstallContext } from '../../install-context';
import { defaultsFor, optionsFor } from '../../options';
import { testPlatforms } from '../../testing/platforms';
import type { Choices } from '../../types';
import { cppWingetPackages } from './cpp';
import { installZip } from './ps';
import { prepareWindows } from './system';

const host = powershellHost();
const logger: Logger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
const IDS = catalogFor('windows').map((t) => t.id);

function allAddons(id: string): Choices {
  const t = getToolchain(id);
  if (!t) throw new Error(id);
  const choices = defaultsFor(t, 'windows');
  const addons = optionsFor(t, 'windows').find((o) => o.key === 'addons');
  if (addons?.kind === 'multi')
    choices['addons'] = addons.choices.map((c) => c.value);
  return choices;
}

async function record(id: string) {
  const t = getToolchain(id);
  if (!t) throw new Error(id);
  const runner = new RecordingRunner();
  const ic = createInstallContext({
    runner,
    ctx: { isRoot: true, user: 'alice', home: 'C:\\Users\\alice' },
    platform: testPlatforms.windows,
    logger,
    yes: true,
    // Offline: version lookups use their pinned fallbacks, so output is stable.
    fetch: (async () => {
      throw new Error('offline');
    }) as typeof fetch,
    exists: () => false,
    listDir: () => [],
  });
  await t.install(ic, allAddons(id));
  return { calls: runner.calls, warnings: ic.warnings };
}

describe('Windows installers', () => {
  it('cover every toolchain except jenv', () => {
    expect(IDS).toEqual([
      'nvm-bun',
      'bun-tools',
      'go',
      'rust',
      'python',
      'pyenv',
      'java',
      'flutter',
      'android',
      'cpp',
      'docker',
      'claude',
    ]);
    expect(getToolchain('jenv')?.platforms).not.toContain('windows');
  });

  it.each(IDS)('%s', async (id) => {
    const { calls, warnings } = await record(id);
    expect(calls.length, id).toBeGreaterThan(0);
    for (const c of calls) {
      const where = `${id}: ${c.label}`;
      // PowerShell only: no bash, sudo or Linux paths.
      expect(c.script, where).not.toMatch(
        /\b(apt-get|sudo|chmod|mktemp)\b|\/usr\/|\/etc\/|\$HOME\/|\bfi$/m,
      );
      if (host)
        expect(powershellSyntaxErrors(windowsScript(c.script)), where).toEqual(
          [],
        );
    }
    expect({ calls, warnings }).toMatchSnapshot();
  });
});

describe('cppWingetPackages', () => {
  it('maps clang, CMake + Ninja and meson; gcc and make are not offered', () => {
    expect(
      cppWingetPackages(['clang'], ['cmake-ninja', 'meson']).map((p) => p.id),
    ).toEqual([
      'LLVM.LLVM',
      'Kitware.CMake',
      'Ninja-build.Ninja',
      'mesonbuild.meson',
      'Ccache.Ccache',
    ]);
    expect(() => cppWingetPackages(['gcc'], [])).toThrow(
      'cpp: compiler gcc is not available on Windows',
    );
  });
});

describe('prepareWindows', () => {
  it('checks winget, then installs git per user', () => {
    const steps = prepareWindows();
    expect(steps.map((s) => s.label)).toEqual([
      'check winget',
      'install base packages',
    ]);
    expect(steps[1]?.script).toContain("--id 'Git.Git' --exact --scope user");
  });

  it.runIf(host)('parses', () => {
    for (const s of prepareWindows())
      expect(powershellSyntaxErrors(windowsScript(s.script))).toEqual([]);
  });
});

describe.runIf(process.platform === 'win32')('installZip, run for real', () => {
  const key = `Software\\DevToolchainTest\\zip-${process.pid}-${Date.now()}`;
  let dir: string;
  const ps = (script: string) =>
    spawnSync('powershell.exe', powershellArgs(windowsScript(script)), {
      encoding: 'utf8',
    });

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'dt-zip-'));
    const made = ps(
      [
        `$d = ${psQuote(dir)}`,
        "$top = Join-Path $d 'tool-1.0'",
        "New-Item -ItemType Directory -Path (Join-Path $top 'bin') | Out-Null",
        "Set-Content -LiteralPath (Join-Path $top 'bin\\tool.cmd') -Value '@echo tool 1.0'",
        "Compress-Archive -Path $top -DestinationPath (Join-Path $d 'tool.zip')",
      ].join('\n'),
    );
    expect(made.status, made.stderr).toBe(0);
  });

  afterAll(() => {
    ps(
      "[Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('Software\\DevToolchainTest', $false)",
    );
    rmSync(dir, { recursive: true, force: true });
  });

  /** Serve the zip from disk: a function shadows the Invoke-WebRequest cmdlet. */
  function run(hashExpr: string | undefined, dest: string) {
    const stub = `function Invoke-WebRequest { param([switch]$UseBasicParsing, [string]$Uri, [string]$OutFile) Copy-Item -LiteralPath ${psQuote(join(dir, 'tool.zip'))} -Destination $OutFile }`;
    return ps(
      [
        stub,
        `$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath ${psQuote(join(dir, 'tool.zip'))}).Hash.ToLower()`,
        installZip({
          urlExpr: "'https://example.com/tool-1.0.zip'",
          hashExpr,
          dest,
          pathDirs: ['bin'],
          pathKey: key,
        }),
        'Invoke-Native tool.cmd',
      ].join('\n'),
    );
  }

  it('unpacks the single top folder as dest, adds bin to PATH, replaces on rerun', () => {
    const dest = join(dir, 'Programs', 'tool');
    for (let i = 0; i < 2; i++) {
      const res = run('$hash', dest);
      expect(res.status, res.stderr).toBe(0);
      expect(res.stdout).toContain('tool 1.0');
    }
    expect(readFileSync(join(dest, 'bin', 'tool.cmd'), 'utf8')).toContain(
      'tool 1.0',
    );
  });

  it('refuses a checksum mismatch and leaves dest alone', () => {
    const dest = join(dir, 'Programs', 'bad');
    const res = run("'00'", dest);
    expect(res.status).toBe(1);
    expect(res.stderr + res.stdout).toContain('checksum mismatch');
    expect(existsSync(dest)).toBe(false);
  });
});

describe('python on Windows ARM64', () => {
  it('looks for the per-user CPython in the -arm64 folder', async () => {
    const runner = new RecordingRunner();
    const ic = createInstallContext({
      runner,
      ctx: { isRoot: false, user: 'alice', home: 'C:\\Users\\alice' },
      platform: { ...testPlatforms.windows, arch: 'arm64' },
      logger,
    });
    await getToolchain('python')?.install(ic, {
      uv: false,
      pipx: false,
      addons: [],
    });
    expect(runner.calls[0]?.script).toContain('Python314-arm64');
  });
});
