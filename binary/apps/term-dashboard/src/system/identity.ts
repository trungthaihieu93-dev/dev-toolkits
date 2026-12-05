import { powershellArgs } from '@dev-toolchain/core';
import type { TdPlatform } from '@dev-toolchain/term-config';
import { failureText, type CommandRunner } from '../exec/command-runner';

/** Who td runs as. */
export interface ProcessIdentity {
  /**
   * Opaque owner id compared with the owner of each client socket: the uid
   * (as text) on Linux and macOS, the user SID on Windows.
   */
  owner: string;
  /** POSIX uid; null on Windows. */
  uid: number | null;
  /** Running as root (POSIX) or with an elevated Administrator token (Windows). */
  privileged: boolean;
  /** Windows Documents folder (OneDrive may redirect it); null elsewhere. */
  documents: string | null;
}

/**
 * One PowerShell run for everything td needs to know about its Windows
 * session. `IsInRole(Administrator)` is true only for an elevated token: UAC
 * gives a non-elevated administrator a token where that group is deny-only.
 */
export const WINDOWS_IDENTITY_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  '$id = [System.Security.Principal.WindowsIdentity]::GetCurrent()',
  '$principal = New-Object System.Security.Principal.WindowsPrincipal($id)',
  '[pscustomobject]@{',
  '  sid = $id.User.Value',
  '  elevated = $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)',
  "  documents = [Environment]::GetFolderPath('MyDocuments')",
  '} | ConvertTo-Json -Compress',
].join('\n');

const SID = /^S-1-\d+(-\d+)+$/;

/** Parse the identity script's output; throws when it is not what td expects. */
export function parseWindowsIdentity(stdout: string): ProcessIdentity {
  let data: unknown;
  try {
    data = JSON.parse(stdout.trim());
  } catch {
    throw new Error('could not read the Windows user identity');
  }
  const { sid, elevated, documents } = (data ?? {}) as Record<string, unknown>;
  if (typeof sid !== 'string' || !SID.test(sid)) {
    throw new Error('could not read the Windows user SID');
  }
  if (typeof elevated !== 'boolean') {
    throw new Error('could not tell whether td runs elevated');
  }
  return {
    owner: sid,
    uid: null,
    privileged: elevated,
    // An empty or relative path means the folder is unknown; the PowerShell
    // profile pages then report it instead of guessing a path.
    documents:
      typeof documents === 'string' && /^[A-Za-z]:\\|^\\\\/.test(documents)
        ? documents
        : null,
  };
}

/**
 * td's identity. On Windows it runs PowerShell through `runner`; any failure
 * throws, so td does not start without knowing whose connections to admit.
 */
export async function processIdentity(
  platform: TdPlatform,
  runner: CommandRunner,
): Promise<ProcessIdentity> {
  if (platform !== 'windows') {
    const uid = process.getuid?.();
    if (uid === undefined) throw new Error('no POSIX uid on this platform');
    return { owner: String(uid), uid, privileged: uid === 0, documents: null };
  }
  const argv = ['powershell.exe', ...powershellArgs(WINDOWS_IDENTITY_SCRIPT)];
  const r = await runner.run(argv, { timeoutMs: 30_000 });
  if (r.code !== 0 || r.error) {
    throw new Error(failureText(['powershell.exe', '(identity)'], r));
  }
  return parseWindowsIdentity(r.stdout);
}
