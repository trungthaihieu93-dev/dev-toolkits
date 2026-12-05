import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { findExecutable } from '../system/environment';

/**
 * A throwaway HOME with every XDG folder inside it and the keyfile gsettings
 * backend, so specs that run real programs never touch the user's dotfiles
 * or dconf database. On Windows it also redirects `USERPROFILE`, `APPDATA`
 * and `LOCALAPPDATA`, and `documents` stands in for the Documents folder
 * (pass it to `createServices`), so no PowerShell profile or Windows
 * Terminal setting of the user is ever read or written. Pass `env` to every
 * runner and child process.
 */
export interface Sandbox {
  root: string;
  home: string;
  /** Sandbox Documents folder (PowerShell profiles on Windows). */
  documents: string;
  env: Record<string, string>;
  cleanup(): Promise<void>;
}

/** Variables Windows programs (PowerShell, taskkill) need to start. */
const WINDOWS_SYSTEM_VARS = [
  'SystemRoot',
  'SystemDrive',
  'windir',
  'ComSpec',
  'PATHEXT',
  'PSModulePath',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
] as const;

export async function createSandbox(prefix = 'td-sbx-'): Promise<Sandbox> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const home = join(root, 'home');
  const documents = join(home, 'Documents');
  const env: Record<string, string> = {
    HOME: home,
    USER: process.env['USER'] ?? 'td',
    LOGNAME: process.env['LOGNAME'] ?? 'td',
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    LANG: 'C.UTF-8',
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_RUNTIME_DIR: join(root, 'run'),
    XDG_DATA_DIRS:
      process.env['XDG_DATA_DIRS'] || '/usr/local/share:/usr/share',
    GSETTINGS_BACKEND: 'keyfile',
  };
  if (process.platform === 'darwin') {
    // td keeps its instance file in $TMPDIR on macOS.
    env['TMPDIR'] = join(root, 'tmp');
  }
  if (process.platform === 'win32') {
    for (const name of WINDOWS_SYSTEM_VARS) {
      const value = process.env[name];
      if (value !== undefined) env[name] = value;
    }
    Object.assign(env, {
      USERPROFILE: home,
      APPDATA: join(home, 'AppData', 'Roaming'),
      LOCALAPPDATA: join(home, 'AppData', 'Local'),
      TEMP: join(root, 'tmp'),
      TMP: join(root, 'tmp'),
      USERNAME: process.env['USERNAME'] ?? 'td',
      // A td started with this env never resolves the real Documents folder.
      TD_DOCUMENTS_DIR: documents,
    });
    // The user's PowerShell module folders hold their own code; keep only
    // the system ones, so a test PowerShell loads nothing of the user's.
    env['PSModulePath'] = (env['PSModulePath'] ?? '')
      .split(';')
      .filter(
        (p) =>
          p &&
          !p
            .toLowerCase()
            .startsWith((process.env['USERPROFILE'] ?? '\0').toLowerCase()),
      )
      .join(';');
  }
  for (const dir of [
    env['XDG_CONFIG_HOME'],
    env['XDG_STATE_HOME'],
    env['XDG_DATA_HOME'],
    documents,
    ...(process.platform === 'win32'
      ? [env['APPDATA'], env['LOCALAPPDATA'], env['TEMP']]
      : []),
    ...(env['TMPDIR'] ? [env['TMPDIR']] : []),
  ]) {
    await mkdir(dir, { recursive: true });
  }
  await mkdir(env['XDG_RUNTIME_DIR'], { recursive: true, mode: 0o700 });
  return {
    root,
    home,
    documents,
    env,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

/** True when every path is inside the sandbox root (case-insensitive on Windows). */
export function insideSandbox(sandbox: Sandbox, ...paths: string[]): boolean {
  const fold = (p: string) =>
    process.platform === 'win32' ? p.toLowerCase() : p;
  const root = fold(
    sandbox.root.endsWith(sep) ? sandbox.root : sandbox.root + sep,
  );
  return paths.every((p) => fold(p).startsWith(root));
}

/** True when every binary is on PATH (for `it.skipIf`). */
export async function haveBinaries(...names: string[]): Promise<boolean> {
  for (const name of names) {
    if ((await findExecutable(name, process.env)) === null) return false;
  }
  return true;
}

/** `pgrep -s <sid>` exit status: 0 when a process remains, 1 when none. */
export function pgrepSession(sid: number): number {
  try {
    execFileSync('pgrep', ['-s', String(sid)], { stdio: 'ignore' });
    return 0;
  } catch (error) {
    return (error as { status?: number }).status ?? -1;
  }
}

/** Resolves once `pred` holds, polling every 20 ms. */
export async function until(
  pred: () => boolean | Promise<boolean>,
  ms = 5000,
  what = 'condition',
): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await pred())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
