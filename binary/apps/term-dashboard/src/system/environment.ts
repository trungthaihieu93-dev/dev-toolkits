import { access, constants, stat } from 'node:fs/promises';
import { delimiter, extname, isAbsolute, join } from 'node:path';
import type { TdPlatform } from '@dev-toolchain/term-config';

export type Env = Readonly<Record<string, string | undefined>>;

/** The folders td reads and writes, resolved once from the environment. */
export interface Dirs {
  platform: TdPlatform;
  home: string;
  /**
   * `$XDG_CONFIG_HOME` or `~/.config`; on Windows `%APPDATA%`. td's own
   * settings live in `<configHome>/term-dashboard`.
   */
  configHome: string;
  /** `$XDG_STATE_HOME` or `~/.local/state`; on Windows `%LOCALAPPDATA%`. */
  stateHome: string;
  /** `$XDG_DATA_HOME` or `~/.local/share` (unused on Windows). */
  dataHome: string;
  /** `$XDG_DATA_DIRS` or `/usr/local/share:/usr/share`; empty on Windows. */
  dataDirs: string[];
  /** `<stateHome>/term-dashboard/backups`; on Windows `%APPDATA%\term-dashboard\backups`. */
  backups: string;
  /** Windows: `%LOCALAPPDATA%` (Windows Terminal settings); null elsewhere. */
  localAppData: string | null;
  /**
   * Windows: the Documents folder that holds the PowerShell profiles, which
   * OneDrive can redirect, so it comes from the shell folder API and never
   * from `USERPROFILE`. Null elsewhere, and when it could not be resolved.
   */
  documents: string | null;
}

/** An XDG variable is used only when it holds an absolute path. */
function xdg(env: Env, name: string, fallback: string): string {
  const value = env[name];
  return value && isAbsolute(value) ? value : fallback;
}

export interface ResolveDirsOptions {
  platform?: TdPlatform;
  /** Windows Documents folder (see `Dirs.documents`). */
  documents?: string | null;
}

export function resolveDirs(
  env: Env,
  home: string,
  opts: ResolveDirsOptions = {},
): Dirs {
  const platform = opts.platform ?? 'linux';
  if (platform === 'windows') {
    const appData = xdg(env, 'APPDATA', join(home, 'AppData', 'Roaming'));
    const localAppData = xdg(
      env,
      'LOCALAPPDATA',
      join(home, 'AppData', 'Local'),
    );
    const documents = opts.documents ?? null;
    return {
      platform,
      home,
      configHome: appData,
      stateHome: localAppData,
      dataHome: localAppData,
      dataDirs: [],
      backups: join(appData, 'term-dashboard', 'backups'),
      localAppData,
      documents: documents && isAbsolute(documents) ? documents : null,
    };
  }
  const stateHome = xdg(env, 'XDG_STATE_HOME', join(home, '.local', 'state'));
  const dataDirs = (env['XDG_DATA_DIRS'] || '/usr/local/share:/usr/share')
    .split(':')
    .filter((d) => isAbsolute(d));
  return {
    platform,
    home,
    configHome: xdg(env, 'XDG_CONFIG_HOME', join(home, '.config')),
    stateHome,
    dataHome: xdg(env, 'XDG_DATA_HOME', join(home, '.local', 'share')),
    dataDirs,
    backups: join(stateHome, 'term-dashboard', 'backups'),
    localAppData: null,
    documents: null,
  };
}

/** Executable extensions tried for a bare name on Windows (`PATHEXT`). */
function pathExtensions(env: Env, name: string): string[] {
  if (process.platform !== 'win32' || extname(name) !== '') return [''];
  const exts = (env['PATHEXT'] || '.COM;.EXE;.BAT;.CMD')
    .split(';')
    .filter(Boolean)
    .map((e) => e.toLowerCase());
  return ['', ...exts];
}

/** Absolute path of an executable on `PATH` (read-only probe, no process). */
export async function findExecutable(
  name: string,
  env: Env,
): Promise<string | null> {
  if (isAbsolute(name) || name.includes('/') || name.includes('\\')) {
    return (await isExecutable(name)) ? name : null;
  }
  for (const dir of (env['PATH'] ?? env['Path'] ?? '').split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    for (const ext of pathExtensions(env, name)) {
      const candidate = join(dir, name + ext);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    // Windows has no execute bit: X_OK only tests existence, so also
    // require a regular file (a folder named like the program is not one).
    await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
