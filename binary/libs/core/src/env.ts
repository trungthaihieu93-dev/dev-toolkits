/**
 * Persisting PATH and environment variables outside Linux (Linux uses
 * writeProfile and /etc/profile.d, unchanged from install-toolchains.sh).
 */
import { psQuote } from './powershell';
import { shQuote } from './shell';

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function userProfileMarker(name: string): string {
  return `# >>> devtools-${name} >>>`;
}

/**
 * macOS, as the user: append a marked block to the login profiles, once.
 * zsh (the default shell) reads ~/.zprofile, created when missing. bash
 * reads ~/.bash_profile when it exists and ~/.profile otherwise; this never
 * creates ~/.bash_profile, which would stop bash from reading ~/.profile.
 */
export function writeUserProfileBlock(name: string, body: string): string {
  if (!NAME_RE.test(name))
    throw new Error(`invalid profile block name: ${JSON.stringify(name)}`);
  const content = body.replace(/\n+$/, '');
  const start = userProfileMarker(name);
  const end = `# <<< devtools-${name} <<<`;
  return [
    'if [ -f "$HOME/.bash_profile" ]; then bash_profile="$HOME/.bash_profile"; else bash_profile="$HOME/.profile"; fi',
    'for f in "$HOME/.zprofile" "$bash_profile"; do',
    `  if [ -f "$f" ] && grep -qF ${shQuote(start)} "$f"; then continue; fi`,
    `  printf '\\n%s\\n%s\\n%s\\n' ${shQuote(start)} ${shQuote(content)} ${shQuote(end)} >> "$f"`,
    'done',
  ].join('\n');
}

/**
 * Windows: add `dir` to the user's PATH, once. The registry value is read
 * and written unexpanded (REG_EXPAND_SZ), so entries such as
 * `%USERPROFILE%\bin` keep their variables; `dir` may use them too. The
 * current session's PATH gets the expanded directory. `key` is the
 * HKEY_CURRENT_USER subkey (tests point it at a throwaway key).
 */
export function addUserPath(dir: string, key = 'Environment'): string {
  if (!dir || dir.includes(';'))
    throw new Error(`invalid PATH entry: ${JSON.stringify(dir)}`);
  return [
    '& {',
    `  $dir = ${psQuote(dir)}`,
    `  $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey(${psQuote(key)})`,
    '  try {',
    "    $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)",
    "    $entries = @($raw -split ';' | Where-Object { $_ })",
    '    if ($entries -notcontains $dir) {',
    "      $key.SetValue('Path', (@($entries) + $dir) -join ';', [Microsoft.Win32.RegistryValueKind]::ExpandString)",
    '    }',
    '  } finally { $key.Close() }',
    '  $expanded = [Environment]::ExpandEnvironmentVariables($dir)',
    '  if (($env:Path -split \';\') -notcontains $expanded) { $env:Path = "$env:Path;$expanded" }',
    '}',
    notifyEnvironmentChange(key),
  ].join('\n');
}

/** Windows: set a user environment variable for new terminals and this session. */
export function setUserEnv(name: string, value: string): string {
  if (!ENV_NAME_RE.test(name) || /^path$/i.test(name))
    throw new Error(`invalid variable name: ${JSON.stringify(name)}`);
  return [
    `[Environment]::SetEnvironmentVariable(${psQuote(name)}, ${psQuote(value)}, 'User')`,
    `Set-Item -LiteralPath ${psQuote(`Env:${name}`)} -Value ${psQuote(value)}`,
  ].join('\n');
}

/**
 * Tell running programs (Explorer, so new terminals) that the user
 * environment changed: SetEnvironmentVariable broadcasts WM_SETTINGCHANGE,
 * so set and remove a throwaway variable. Skipped for test keys.
 */
function notifyEnvironmentChange(key: string): string {
  if (key !== 'Environment') return '';
  return [
    "[Environment]::SetEnvironmentVariable('DEV_TOOLCHAIN_REFRESH', '1', 'User')",
    "[Environment]::SetEnvironmentVariable('DEV_TOOLCHAIN_REFRESH', $null, 'User')",
  ].join('\n');
}
