import { execFileSync } from 'node:child_process';
import { userInfo as osUserInfo } from 'node:os';
import { osFromNode, type Os } from './platform';
import { powershellArgs } from './powershell';

/** Who the installers act for and how commands are elevated. */
export interface Context {
  /** True when the CLI itself runs as root (e.g. `sudo npx ...`) or, on Windows, elevated. */
  isRoot: boolean;
  /** Target user that user-level tools are installed for (never root). */
  user: string;
  /** Target user's home directory (passwd database, directory service or profile folder). */
  home: string;
}

/**
 * Prelude for every command run as the target user: tool dirs on PATH, nvm
 * loaded. Identical to USER_ENV in install-toolchains.sh.
 */
export const USER_ENV =
  'export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.bun/bin:$PATH"; export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh";';

/** Elevation facts of the current Windows process. */
export interface WindowsIdentity {
  /** The token is elevated (member of Administrators, UAC accepted). */
  elevated: boolean;
  /** Owner of explorer.exe in this session: the signed-in user; undefined without a desktop. */
  interactiveUser?: string;
  /** The signed-in user could not be determined (WMI error). */
  probeFailed?: boolean;
}

export interface ResolveContextOptions {
  /** Value of `--user`; only allowed when running as root (or with `dryRun`); never on Windows. */
  user?: string;
  /**
   * Nothing will be executed, so a non-root caller may preview `--user NAME`:
   * the context targets NAME (looked up as usual) with isRoot false.
   */
  dryRun?: boolean;
  /** Defaults to the OS of process.platform. */
  os?: Os;
  getuid?: () => number;
  env?: NodeJS.ProcessEnv;
  /**
   * Returns a passwd line (`name:x:uid:gid:gecos:home:shell`) for a name or
   * uid, or undefined. Defaults to getent (Linux) or dscacheutil (macOS).
   */
  getent?: (key: string) => string | undefined;
  /** Windows: the current account; defaults to os.userInfo(). */
  userInfo?: () => { username: string; homedir: string };
  /** Windows: elevation probe; defaults to a PowerShell query. */
  windowsIdentity?: () => WindowsIdentity;
}

export function getentPasswd(key: string): string | undefined {
  try {
    const out = execFileSync('getent', ['passwd', key], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.split('\n')[0] || undefined;
  } catch {
    return undefined;
  }
}

/**
 * macOS has no getent: ask the directory service (`dscacheutil -q user`) by
 * name or uid and shape the answer as a passwd line.
 */
export function dscacheutilPasswd(
  key: string,
  run: (args: string[]) => string = (args) =>
    execFileSync('dscacheutil', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
): string | undefined {
  let out: string;
  try {
    out = run(['-q', 'user', '-a', /^\d+$/.test(key) ? 'uid' : 'name', key]);
  } catch {
    return undefined;
  }
  const fields: Record<string, string> = {};
  for (const line of out.split('\n')) {
    const m = /^(\w+): ?(.*)$/.exec(line.trim());
    if (m && !(m[1] in fields)) fields[m[1]] = m[2];
  }
  if (!fields['name']) return undefined;
  return [
    fields['name'],
    'x',
    fields['uid'] ?? '',
    fields['gid'] ?? '',
    fields['gecos'] ?? '',
    fields['dir'] ?? '',
    fields['shell'] ?? '',
  ].join(':');
}

const IDENTITY_SCRIPT = [
  '$id = [Security.Principal.WindowsIdentity]::GetCurrent()',
  '$elevated = ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
  '$session = (Get-Process -Id $PID).SessionId',
  "$owner = ''",
  "$probe = 'ok'",
  'try {',
  '  $explorer = Get-CimInstance Win32_Process -Filter "Name=\'explorer.exe\' AND SessionId=$session" -ErrorAction Stop | Select-Object -First 1',
  '  if ($explorer) { $owner = (Invoke-CimMethod -InputObject $explorer -MethodName GetOwner -ErrorAction Stop).User }',
  "} catch { $probe = 'failed' }",
  '"$elevated|$owner|$probe"',
].join('\n');

/** Ask PowerShell whether this process is elevated and who is signed in. */
export function probeWindowsIdentity(): WindowsIdentity {
  const out = execFileSync('powershell.exe', powershellArgs(IDENTITY_SCRIPT), {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  const [elevated, owner, probe] = out.split('|');
  return {
    elevated: elevated === 'True',
    interactiveUser: owner || undefined,
    probeFailed: probe !== 'ok',
  };
}

/** A target-user failure caused by the arguments or invocation (--user, SUDO_USER), as opposed to the system. */
export class ContextUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContextUsageError';
  }
}

function defaultGetuid(): number {
  if (typeof process.getuid !== 'function') {
    throw new Error('this platform has no user ids');
  }
  return process.getuid();
}

function lookup(
  getent: (key: string) => string | undefined,
  key: string,
  notFound: string,
  usage: boolean,
): { user: string; home: string } {
  const fields = getent(key)?.split(':');
  const user = fields?.[0];
  const home = fields?.[5];
  if (!user) {
    throw usage ? new ContextUsageError(notFound) : new Error(notFound);
  }
  if (!home) throw new Error(`no home directory for user: ${user}`);
  return { user, home };
}

const NO_TARGET =
  'no non-root target user; run via sudo from your account or pass --user NAME';

/** `DOMAIN\name` or `name` -> lower-case `name` (Windows account names ignore case). */
function accountName(name: string): string {
  return (name.split('\\').pop() ?? name).toLowerCase();
}

function resolveWindowsContext(opts: ResolveContextOptions): Context {
  if (opts.user)
    throw new ContextUsageError(
      '--user is not supported on Windows; dev-toolchain installs for the current user',
    );
  const info = (opts.userInfo ?? osUserInfo)();
  const id = (opts.windowsIdentity ?? probeWindowsIdentity)();
  if (id.elevated && id.probeFailed)
    throw new ContextUsageError(
      "this terminal is elevated, but the signed-in user could not be determined; run from your own account's elevated terminal, or from a normal one",
    );
  if (
    id.elevated &&
    id.interactiveUser &&
    accountName(id.interactiveUser) !== accountName(info.username)
  ) {
    throw new ContextUsageError(
      `this elevated terminal runs as ${info.username}, but ${id.interactiveUser} is signed in; ` +
        "tools would be installed into the wrong profile. Run from your own account's elevated terminal",
    );
  }
  return { isRoot: id.elevated, user: info.username, home: info.homedir };
}

export function resolveContext(opts: ResolveContextOptions = {}): Context {
  const os = opts.os ?? osFromNode(process.platform) ?? 'linux';
  if (os === 'windows') return resolveWindowsContext(opts);

  const getuid = opts.getuid ?? defaultGetuid;
  const env = opts.env ?? process.env;
  const getent =
    opts.getent ??
    (os === 'macos' ? (k) => dscacheutilPasswd(k) : getentPasswd);
  const uid = getuid();

  if (uid !== 0) {
    if (opts.user && opts.dryRun) {
      const target = lookup(
        getent,
        opts.user,
        `user not found: ${opts.user}`,
        true,
      );
      if (target.user === 'root') throw new ContextUsageError(NO_TARGET);
      return { isRoot: false, ...target };
    }
    if (opts.user)
      throw new ContextUsageError(
        '--user needs root (run with sudo, or drop --user)',
      );
    const { user, home } = lookup(
      getent,
      String(uid),
      `cannot resolve the current user (uid ${uid})`,
      false,
    );
    return { isRoot: false, user, home };
  }

  const target = opts.user || env['SUDO_USER'] || '';
  if (!target || target === 'root') throw new ContextUsageError(NO_TARGET);
  const { user, home } = lookup(
    getent,
    target,
    `user not found: ${target}`,
    true,
  );
  if (user === 'root') throw new ContextUsageError(NO_TARGET);
  return { isRoot: true, user, home };
}
