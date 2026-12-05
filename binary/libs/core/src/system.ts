import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { machine } from 'node:os';
import { posix, win32 } from 'node:path';

export function isLinux(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'linux';
}

/** Default PATHEXT when the variable is unset (Windows). */
const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';

export interface HasCommandOptions {
  /** Platform whose PATH rules apply; defaults to process.platform. */
  platform?: NodeJS.Platform;
  /** Windows only: executable extensions; defaults to the PATHEXT variable. */
  pathExt?: string;
}

/**
 * True if `cmd` is an executable file on PATH (like `command -v`). On Windows
 * PATH is split on `;` and each PATHEXT extension is tried; there is no
 * execute bit there, so any existing file counts.
 */
export function hasCommand(
  cmd: string,
  pathEnv: string = defaultPathEnv(),
  isExecutable?: (file: string) => boolean,
  opts: HasCommandOptions = {},
): boolean {
  const windows = (opts.platform ?? process.platform) === 'win32';
  if (!cmd || cmd.includes('/') || (windows && cmd.includes('\\')))
    return false;
  const path = windows ? win32 : posix;
  const check = isExecutable ?? (windows ? isFile : defaultIsExecutable);
  const exts = windows
    ? (opts.pathExt ?? process.env['PATHEXT'] ?? DEFAULT_PATHEXT)
        .split(';')
        .filter(Boolean)
    : [''];
  return pathEnv
    .split(path.delimiter)
    .filter(Boolean)
    .some((dir) => exts.some((ext) => check(path.join(dir, cmd + ext))));
}

/** PATH, read case-insensitively (Windows spells it `Path`). */
function defaultPathEnv(): string {
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH');
  return (key && process.env[key]) || '';
}

function defaultIsExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function hasApt(
  check: (cmd: string) => boolean = (cmd) => hasCommand(cmd),
): boolean {
  return check('apt-get');
}

/** Parse /etc/os-release (KEY=VALUE, optional single/double quotes) into a map. */
export function osRelease(
  read: () => string = () => readFileSync('/etc/os-release', 'utf8'),
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const raw of read().split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq);
    let value = line.slice(eq + 1);
    const quote = value[0];
    if (
      (quote === '"' || quote === "'") &&
      value.endsWith(quote) &&
      value.length >= 2
    ) {
      value = value.slice(1, -1);
      if (quote === '"') value = value.replace(/\\(["\\$`])/g, '$1');
    }
    result[key] = value;
  }
  return result;
}

/**
 * Map the kernel machine name (or Node's process.arch) to a Debian-style
 * architecture (amd64, arm64).
 */
export function arch(machineName: string = machine()): 'amd64' | 'arm64' {
  switch (machineName) {
    case 'x86_64':
    case 'x64':
    case 'AMD64':
      return 'amd64';
    case 'aarch64':
    case 'arm64':
      return 'arm64';
    default:
      throw new Error(`unsupported architecture: ${machineName}`);
  }
}
