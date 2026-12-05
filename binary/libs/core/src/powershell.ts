/**
 * PowerShell counterparts of the bash helpers: quoting and the wrapper every
 * Windows step runs in. Scripts target Windows PowerShell 5.1, which every
 * supported Windows ships, so they also run under PowerShell 7.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasCommand } from './system';

/**
 * Quote a value as one PowerShell single-quoted string. PowerShell treats the
 * typographic quotes U+2018-U+201B like `'`, so they are doubled as well.
 * Use for every value interpolated into a PowerShell script.
 */
export function psQuote(value: string): string {
  return `'${value.replace(/['‘’‚‛]/g, (q) => q + q)}'`;
}

/**
 * Prelude of every Windows step:
 * - Stop on errors; no progress bars (they slow downloads down a lot in 5.1).
 * - Invoke-Native: run a native command and fail on a non-zero exit code,
 *   which $ErrorActionPreference does not do in 5.1. Never redirect a native
 *   command's stderr (2>&1): in 5.1 that turns its lines into errors.
 * - Update-SessionPath: reload the user and machine environment and PATH
 *   from the registry, expanding %VAR% entries, and keep this session's own
 *   entries, so tools installed by an earlier step are found.
 */
export const PS_PRELUDE = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  '[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  // No param block: every token (also -C, -Command, ...) reaches the native command unchanged.
  'function Invoke-Native {',
  '  $cmd, $rest = $args',
  '  & $cmd @rest',
  '  if ($LASTEXITCODE -ne 0) { throw "$cmd exited with code $LASTEXITCODE" }',
  '}',
  // Variables first (user values win, machine values fill gaps), so PATH
  // entries such as %NVM_HOME% or %JAVA_HOME%\bin that an earlier step
  // created can be expanded: Windows never expands %VAR% while looking up a
  // command on PATH.
  'function Update-SessionPath {',
  "  foreach ($scope in 'Machine', 'User') {",
  '    $vars = [Environment]::GetEnvironmentVariables($scope)',
  '    foreach ($name in $vars.Keys) {',
  "      if ($name -eq 'Path') { continue }",
  '      if ($scope -eq \'User\' -or -not (Test-Path -LiteralPath "Env:$name")) { Set-Item -LiteralPath "Env:$name" -Value $vars[$name] }',
  '    }',
  '  }',
  "  $parts = @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'), $env:Path) -join ';'",
  "  $env:Path = (($parts -split ';') | Where-Object { $_ } | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_) } | Select-Object -Unique) -join ';'",
  '}',
  'Update-SessionPath',
  'Set-Location -LiteralPath $HOME',
].join('\n');

/** A Windows step: the prelude, then the script. */
export function windowsScript(script: string): string {
  return `${PS_PRELUDE}\n${script}`;
}

/** Base64 of the UTF-16LE text, as `powershell -EncodedCommand` expects. */
export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

/** Arguments for running `script` non-interactively with powershell.exe. */
export function powershellArgs(script: string): string[] {
  return [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-EncodedCommand',
    encodePowerShell(script),
  ];
}

/** powershell.exe on Windows, else pwsh when installed; undefined without either. */
export function powershellHost(
  platform: NodeJS.Platform = process.platform,
  has: (cmd: string) => boolean = (cmd) => hasCommand(cmd),
): string | undefined {
  if (platform === 'win32') return 'powershell.exe';
  return has('pwsh') ? 'pwsh' : undefined;
}

const PARSE_SCRIPT = [
  '$errors = $null',
  '[void][System.Management.Automation.Language.Parser]::ParseFile($env:DT_PS_FILE, [ref]$null, [ref]$errors)',
  'foreach ($e in $errors) { "line $($e.Extent.StartLineNumber): $($e.Message)" }',
].join('\n');

/**
 * Parse errors of a PowerShell script (empty when it parses), or undefined
 * when no PowerShell is available (or `host` is null). Test helper, the counterpart of `bash -n`;
 * it parses only and never runs the script.
 */
export function powershellSyntaxErrors(
  script: string,
  host: string | null = powershellHost() ?? null,
): string[] | undefined {
  if (!host) return undefined;
  const dir = mkdtempSync(join(tmpdir(), 'dt-ps-'));
  try {
    const file = join(dir, 'script.ps1');
    // BOM: Windows PowerShell 5.1 reads BOM-less files in the ANSI code page.
    writeFileSync(file, String.fromCharCode(0xfeff) + script, 'utf8');
    const res = spawnSync(host, powershellArgs(PARSE_SCRIPT), {
      encoding: 'utf8',
      env: { ...process.env, DT_PS_FILE: file },
    });
    if (res.error) throw res.error;
    if (res.status !== 0)
      throw new Error(`PowerShell parser failed: ${res.stderr}`);
    return res.stdout.split(/\r?\n/).filter(Boolean);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
