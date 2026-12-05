import { randomBytes } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import type { TdPlatform } from '@dev-toolchain/term-config';
import { renameReplacing } from '../system/atomic-rename';
import { LOOPBACK } from './listen';
import { instanceProof, secretsEqual } from './session';

/** What a running td records so a second td can reuse it. */
export interface InstanceInfo {
  port: number;
  pid: number;
  instanceSecret: string;
  /**
   * Pids of the terminal processes td started (macOS `script`, Windows
   * PowerShell), so a later td can end the ones a crashed td left behind.
   */
  ptys?: number[];
}

/** At most this many terminal pids are recorded (and trusted). */
const MAX_RECORDED_PTYS = 64;

/**
 * Where the instance file lives:
 * - Linux: `$XDG_RUNTIME_DIR/term-dashboard/instance.json`, or
 *   `~/.local/state/term-dashboard/instance.json` without XDG_RUNTIME_DIR;
 * - macOS: `$TMPDIR/term-dashboard/instance.json` (TMPDIR is per user);
 * - Windows: `%LOCALAPPDATA%\term-dashboard\instance.json`.
 */
export function instanceFilePath(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  platform: TdPlatform = 'linux',
): string {
  const absolute = (name: string) => {
    const v = env[name];
    return v && isAbsolute(v) ? v : null;
  };
  const base =
    platform === 'windows'
      ? (absolute('LOCALAPPDATA') ?? join(home, 'AppData', 'Local'))
      : ((platform === 'macos'
          ? absolute('TMPDIR')
          : absolute('XDG_RUNTIME_DIR')) ?? join(home, '.local', 'state'));
  return join(base, 'term-dashboard', 'instance.json');
}

function parseInstance(text: string): InstanceInfo | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const { port, pid, instanceSecret, ptys } = data as Record<string, unknown>;
  const isPort = (v: unknown): v is number =>
    Number.isInteger(v) && (v as number) > 0 && (v as number) < 65536;
  const isPid = (v: unknown): v is number =>
    Number.isInteger(v) && (v as number) > 0;
  if (!isPort(port) || !isPid(pid)) return null;
  if (
    typeof instanceSecret !== 'string' ||
    !/^[A-Za-z0-9_-]{16,256}$/.test(instanceSecret)
  ) {
    return null;
  }
  const info: InstanceInfo = { port, pid, instanceSecret };
  if (
    Array.isArray(ptys) &&
    ptys.length <= MAX_RECORDED_PTYS &&
    ptys.every(isPid)
  ) {
    info.ptys = ptys;
  }
  return info;
}

/** Write the instance file atomically: folder 0700, file 0600. */
export async function writeInstanceFile(
  file: string,
  info: InstanceInfo,
): Promise<void> {
  const dir = dirname(file);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(tmp, `${JSON.stringify(info)}\n`, {
      mode: 0o600,
      flag: 'wx',
    });
    await renameReplacing(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/**
 * Read the instance file, trusting it only when it is a regular file (not a
 * link) with well-formed contents, and on POSIX also owned by `uid` with mode
 * 0600. `uid` is null on Windows, which has neither: there the file is
 * private because `%LOCALAPPDATA%` is readable by its user only. Anything
 * else returns null.
 */
export async function readInstanceFile(
  file: string,
  uid: number | null,
): Promise<InstanceInfo | null> {
  try {
    const info = await lstat(file);
    if (!info.isFile()) return null;
    if (uid !== null && (info.uid !== uid || (info.mode & 0o777) !== 0o600)) {
      return null;
    }
    return parseInstance(await readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Delete the instance file if it still belongs to `pid`. */
export async function removeInstanceFile(
  file: string,
  pid: number,
  uid: number | null,
): Promise<void> {
  const current = await readInstanceFile(file, uid);
  if (current?.pid === pid) await rm(file, { force: true });
}

/**
 * Whether `pid` is a live process of ours. EPERM means the pid was reused by
 * another user's process, so it is not a td we started.
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export interface InstanceProbeDeps {
  uid: number | null;
  fetch: typeof fetch;
  isAlive: (pid: number) => boolean;
  timeoutMs?: number;
}

const baseUrl = (port: number) => `http://${LOOPBACK}:${port}`;

/**
 * The running td described by `file`, or null (the file is then stale). It
 * counts only when the file is trusted, its pid is one of our live processes,
 * and `/api/health` on its port reports that pid and proves it knows the
 * instance secret for a fresh challenge. A process that took over the port
 * or the pid is never trusted, and the secret is never sent to it.
 */
export async function findRunningInstance(
  file: string,
  deps: InstanceProbeDeps,
): Promise<InstanceInfo | null> {
  const info = await readInstanceFile(file, deps.uid);
  if (!info || !deps.isAlive(info.pid)) return null;
  const challenge = randomBytes(32).toString('base64url');
  try {
    const res = await deps.fetch(
      `${baseUrl(info.port)}/api/health?challenge=${challenge}`,
      { signal: AbortSignal.timeout(deps.timeoutMs ?? 2000) },
    );
    if (!res.ok) return null;
    const health = (await res.json()) as {
      app?: unknown;
      pid?: unknown;
      proof?: unknown;
    };
    const proven =
      typeof health.proof === 'string' &&
      secretsEqual(health.proof, instanceProof(info.instanceSecret, challenge));
    return health.app === 'term-dashboard' && health.pid === info.pid && proven
      ? info
      : null;
  } catch {
    return null;
  }
}

/** Ask the running instance for a fresh launch code. */
export async function requestLaunchCode(
  info: InstanceInfo,
  fetchFn: typeof fetch,
  timeoutMs = 2000,
): Promise<string> {
  const res = await fetchFn(`${baseUrl(info.port)}/api/launch-code`, {
    method: 'POST',
    headers: { authorization: `Bearer ${info.instanceSecret}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`running td refused a launch code (HTTP ${res.status})`);
  }
  const body = (await res.json()) as { code?: unknown };
  if (typeof body.code !== 'string' || body.code.length === 0) {
    throw new Error('running td returned no launch code');
  }
  return body.code;
}
