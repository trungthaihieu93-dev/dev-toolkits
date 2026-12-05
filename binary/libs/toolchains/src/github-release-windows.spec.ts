import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  powershellArgs,
  powershellHost,
  powershellSyntaxErrors,
  psQuote,
  windowsScript,
} from '@dev-toolchain/core';
import {
  installGithubBinary,
  installGithubBinaryWindows,
  WINDOWS_BIN_DIR,
} from './github-release';

const BASE =
  'https://github.com/golangci/golangci-lint/releases/download/v2.1.0';
const spec = {
  url: `${BASE}/golangci-lint-2.1.0-windows-amd64.zip`,
  sha256Url: `${BASE}/golangci-lint-2.1.0-checksums.txt`,
  binName: 'golangci-lint.exe',
  archive: 'zip' as const,
  innerPath: 'golangci-lint-2.1.0-windows-amd64/golangci-lint.exe',
};

describe('installGithubBinary on macOS', () => {
  it('verifies with shasum, which macOS ships instead of sha256sum', () => {
    const script = installGithubBinary({
      url: 'https://example.com/tool.tar.gz',
      sha256Url: 'https://example.com/tool.sha256',
      binName: 'tool',
      archive: 'tar.gz',
      sha256Tool: 'shasum',
    });
    expect(script).toContain('| shasum -a 256 -c -s -');
    expect(script).not.toContain('sha256sum');
  });
});

describe('installGithubBinaryWindows', () => {
  it('defaults to a per-user folder that keeps %LOCALAPPDATA% unexpanded', () => {
    expect(WINDOWS_BIN_DIR.split(String.fromCharCode(92))).toEqual([
      '%LOCALAPPDATA%',
      'Programs',
      'dev-toolchain',
      'bin',
    ]);
  });

  it('downloads, verifies with Get-FileHash and puts the folder on PATH', () => {
    const script = installGithubBinaryWindows(spec);
    expect(script).toContain(
      `Invoke-WebRequest -UseBasicParsing -Uri ${psQuote(spec.url)} -OutFile $file`,
    );
    expect(script).toContain('Get-FileHash -Algorithm SHA256');
    expect(script).toContain(
      `[Environment]::ExpandEnvironmentVariables(${psQuote(WINDOWS_BIN_DIR)})`,
    );
    expect(script).toContain(psQuote(WINDOWS_BIN_DIR));
  });

  it('rejects unsafe specs', () => {
    expect(() =>
      installGithubBinaryWindows({ ...spec, url: 'http://example.com/x.zip' }),
    ).toThrow('asset URL must use https');
    expect(() =>
      installGithubBinaryWindows({ ...spec, innerPath: '..\\evil.exe' }),
    ).toThrow('innerPath must be relative');
    expect(() =>
      installGithubBinaryWindows({ ...spec, innerPath: 'C:\\evil.exe' }),
    ).toThrow('innerPath must be relative');
    expect(() =>
      installGithubBinaryWindows({ ...spec, binName: '../x.exe' }),
    ).toThrow('invalid binary name');
  });

  it.runIf(powershellHost())('parses as PowerShell', () => {
    expect(powershellSyntaxErrors(installGithubBinaryWindows(spec))).toEqual(
      [],
    );
    expect(
      powershellSyntaxErrors(
        installGithubBinaryWindows({
          ...spec,
          archive: 'raw',
          sha256Url: undefined,
        }),
      ),
    ).toEqual([]);
  });

  describe.runIf(process.platform === 'win32')('run for real', () => {
    const key = `Software\\DevToolchainTest\\gh-${process.pid}-${Date.now()}`;
    let dir: string;
    const ps = (script: string) =>
      spawnSync('powershell.exe', powershellArgs(windowsScript(script)), {
        encoding: 'utf8',
      });

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'dt-gh-'));
      // A release zip with the binary in a subfolder, and its checksums file.
      const made = ps(
        [
          `$d = ${psQuote(dir)}`,
          "$inner = Join-Path $d 'golangci-lint-2.1.0-windows-amd64'",
          'New-Item -ItemType Directory -Path $inner | Out-Null',
          "Set-Content -LiteralPath (Join-Path $inner 'golangci-lint.exe') -Value 'fake binary'",
          "Compress-Archive -Path $inner -DestinationPath (Join-Path $d 'release.zip')",
          "$h = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $d 'release.zip')).Hash.ToLower()",
          'Set-Content -LiteralPath (Join-Path $d \'good.txt\') -Value @("0000  other.zip", "$h  *golangci-lint-2.1.0-windows-amd64.zip")',
          "Set-Content -LiteralPath (Join-Path $d 'bad.txt') -Value ('f' * 64 + '  golangci-lint-2.1.0-windows-amd64.zip')",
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

    /** Serve the release URLs from local files: a function shadows the cmdlet. */
    function run(sums: string, dest: string) {
      const stub = [
        `$files = @{ ${psQuote(spec.url)} = ${psQuote(join(dir, 'release.zip'))}; ${psQuote(spec.sha256Url)} = ${psQuote(join(dir, sums))} }`,
        'function Invoke-WebRequest { param([switch]$UseBasicParsing, [string]$Uri, [string]$OutFile) Copy-Item -LiteralPath $files[$Uri] -Destination $OutFile }',
      ].join('\n');
      return ps(
        `${stub}\n${installGithubBinaryWindows({ ...spec, dest, pathKey: key })}`,
      );
    }

    it('installs the verified binary into dest', () => {
      const dest = join(dir, 'bin');
      const res = run('good.txt', dest);
      expect(res.status, res.stderr).toBe(0);
      expect(readFileSync(join(dest, 'golangci-lint.exe'), 'utf8').trim()).toBe(
        'fake binary',
      );
    });

    it('fails on a checksum mismatch and installs nothing', () => {
      const dest = join(dir, 'bin-bad');
      const res = run('bad.txt', dest);
      expect(res.status).toBe(1);
      expect(res.stderr + res.stdout).toContain('sha256 mismatch');
      expect(existsSync(join(dest, 'golangci-lint.exe'))).toBe(false);
    });
  });
});
