import { spawnSync } from 'node:child_process';
import {
  encodePowerShell,
  powershellArgs,
  powershellHost,
  powershellSyntaxErrors,
  psQuote,
  PS_PRELUDE,
  windowsScript,
} from './powershell';

const host = powershellHost();

/** Run a script through the real PowerShell; stdout and exit code. */
function runPs(script: string): { stdout: string; status: number | null } {
  const res = spawnSync(host as string, powershellArgs(script), {
    encoding: 'utf8',
  });
  return { stdout: res.stdout.trim(), status: res.status };
}

describe('psQuote', () => {
  it('wraps in single quotes and doubles every kind of single quote', () => {
    expect(psQuote('plain')).toBe("'plain'");
    expect(psQuote("it's")).toBe("'it''s'");
    expect(psQuote('D\u2019Angelo')).toBe("'D\u2019\u2019Angelo'");
    expect(psQuote('\u2018\u201A\u201B')).toBe(
      "'\u2018\u2018\u201A\u201A\u201B\u201B'",
    );
    expect(psQuote('')).toBe("''");
  });

  it.runIf(host)(
    'round-trips hostile values through the real PowerShell',
    () => {
      const values = [
        "it's",
        'D\u2019Angelo',
        '$(Get-Date) $env:PATH `n "double"',
        'semi; colon & pipe | gt >',
        'tab\there',
        '\u2018x\u2019',
      ];
      for (const value of values) {
        const out = runPs(
          `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::Write(${psQuote(value)})`,
        );
        expect(out.stdout).toBe(value);
      }
    },
  );
});

describe('encodePowerShell', () => {
  it('is base64 of UTF-16LE', () => {
    expect(encodePowerShell('ab')).toBe(
      Buffer.from('a\0b\0', 'binary').toString('base64'),
    );
  });

  it('builds non-interactive arguments with the encoded script last', () => {
    const args = powershellArgs('Write-Output 1');
    expect(args.slice(0, -1)).toEqual([
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
    ]);
    expect(
      Buffer.from(args.at(-1) as string, 'base64').toString('utf16le'),
    ).toBe('Write-Output 1');
  });
});

describe('windowsScript', () => {
  it('puts the prelude before the script', () => {
    expect(windowsScript('Write-Output hi')).toBe(
      `${PS_PRELUDE}\nWrite-Output hi`,
    );
  });

  it.runIf(host)('parses', () => {
    expect(powershellSyntaxErrors(windowsScript('Write-Output hi'))).toEqual(
      [],
    );
  });

  it.runIf(host)('stops on a cmdlet error with exit code 1', () => {
    const out = runPs(
      windowsScript(
        "Write-Output before\nGet-Item -LiteralPath 'Z:\\no\\such\\path'\nWrite-Output after",
      ),
    );
    expect(out.status).toBe(1);
    expect(out.stdout).toContain('before');
    expect(out.stdout).not.toContain('after');
  });

  it.runIf(host)('Invoke-Native fails on a non-zero native exit code', () => {
    const native =
      process.platform === 'win32' ? "'cmd.exe' /c exit 3" : "'sh' -c 'exit 3'";
    const out = runPs(
      windowsScript(`Invoke-Native ${native}\nWrite-Output after`),
    );
    expect(out.status).toBe(1);
    expect(out.stdout).not.toContain('after');
  });

  it.runIf(host)('runs to the end with exit code 0', () => {
    const out = runPs(windowsScript("Write-Output 'done'"));
    expect(out).toEqual({ stdout: 'done', status: 0 });
  });
});

describe('powershellSyntaxErrors', () => {
  it('is undefined without a PowerShell host', () => {
    expect(powershellSyntaxErrors('x', null)).toBeUndefined();
    expect(powershellHost('linux', () => false)).toBeUndefined();
    expect(powershellHost('linux', (c) => c === 'pwsh')).toBe('pwsh');
    expect(powershellHost('win32', () => false)).toBe('powershell.exe');
  });

  it.runIf(host)('reports parse errors with line numbers', () => {
    const errors = powershellSyntaxErrors('Write-Output ok\nif ($true) {');
    expect(errors?.length).toBeGreaterThan(0);
    expect(errors?.[0]).toMatch(/^line \d+: /);
  });
});

describe('Invoke-Native argument passing', () => {
  it.runIf(process.platform === 'win32')(
    'passes tokens that look like its own parameters (-C, -Command) unchanged',
    () => {
      const out = runPs(
        windowsScript(
          'Invoke-Native cmd.exe /c echo -C -Command -Arguments ok',
        ),
      );
      expect(out).toEqual({ stdout: '-C -Command -Arguments ok', status: 0 });
    },
  );
});

describe('Update-SessionPath', () => {
  it.runIf(process.platform === 'win32')(
    'expands %VAR% PATH entries so commands under them are found',
    () => {
      // A PATH entry that names a variable, as nvm-windows and JAVA_HOME do.
      const out = runPs(
        windowsScript(
          [
            "$env:DT_TOOL_HOME = Join-Path ([IO.Path]::GetTempPath()) 'dt-tool-home'",
            '$env:Path = "%DT_TOOL_HOME%\\bin;$env:Path"',
            'Update-SessionPath',
            "if (($env:Path -split ';') -contains (Join-Path $env:DT_TOOL_HOME 'bin')) { 'expanded' } else { 'raw' }",
          ].join('\n'),
        ),
      );
      expect(out).toEqual({ stdout: 'expanded', status: 0 });
    },
  );
});
