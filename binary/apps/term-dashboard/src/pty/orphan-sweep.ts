import { powershellArgs } from '@dev-toolchain/core';
import type { TdPlatform } from '@dev-toolchain/term-config';
import type { CommandRunner } from '../exec/command-runner';

/**
 * Ends the terminals a td that died without its exit handlers left behind.
 * Linux needs none: `setpriv --pdeathsig HUP` ends them with td. On macOS
 * and Windows, td records each terminal's pid in the instance file; the next
 * td checks every recorded pid before it touches it, so a pid reused by an
 * unrelated process is never signalled:
 *
 * - macOS: the process is still `script`, it is its own process group (td
 *   starts it detached), and it was orphaned (parent pid 1).
 * - Windows: the process is still `powershell.exe` or `pwsh.exe`, and its
 *   parent pid is the dead td's pid (Windows does not reparent).
 *
 * On Windows, Node puts the processes it spawns in a job object that ends
 * them when td's process ends, and in tests PowerShell ended with a td that
 * was killed outright; the sweep is the safety net for a runtime or a
 * process that escapes that job.
 */
export interface OrphanSweepInput {
  /** Pid of the td that wrote the instance file (no longer alive). */
  tdPid: number;
  ptys: number[];
}

export interface ProcessFacts {
  pid: number;
  ppid: number;
  pgid: number | null;
  name: string;
}

const WINDOWS_FACTS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  "$ids = @($env:TD_PIDS -split ',' | ForEach-Object { [int]$_ })",
  '$rows = @(foreach ($id in $ids) {',
  '  Get-CimInstance Win32_Process -Filter "ProcessId = $id" | ForEach-Object {',
  '    [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = [string]$_.Name }',
  '  }',
  '})',
  'ConvertTo-Json -Compress -InputObject $rows',
].join('\n');

/** Parse `ps -o pid=,ppid=,pgid=,comm= -p ...` output. */
export function parsePsFacts(text: string): ProcessFacts[] {
  const out: ProcessFacts[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (m) {
      out.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        pgid: Number(m[3]),
        name: m[4],
      });
    }
  }
  return out;
}

/** Parse the Windows facts script's JSON (an array, or one object). */
export function parseWindowsFacts(stdout: string): ProcessFacts[] {
  const data: unknown = JSON.parse(stdout.trim() || '[]');
  const list = Array.isArray(data) ? data : data === null ? [] : [data];
  return list.flatMap((r) => {
    const { pid, ppid, name } = (r ?? {}) as Record<string, unknown>;
    return Number.isInteger(pid) &&
      Number.isInteger(ppid) &&
      typeof name === 'string'
      ? [{ pid: pid as number, ppid: ppid as number, pgid: null, name }]
      : [];
  });
}

const baseName = (name: string) => name.split(/[\\/]/).pop() ?? name;

/** The recorded pids that are still td's orphaned terminals (see above). */
export function orphansOf(
  platform: TdPlatform,
  input: OrphanSweepInput,
  facts: readonly ProcessFacts[],
): number[] {
  const recorded = new Set(input.ptys);
  return facts
    .filter((f) => recorded.has(f.pid))
    .filter((f) =>
      platform === 'macos'
        ? baseName(f.name) === 'script' && f.ppid === 1 && f.pgid === f.pid
        : platform === 'windows'
          ? /^(powershell|pwsh)\.exe$/i.test(baseName(f.name)) &&
            f.ppid === input.tdPid
          : false,
    )
    .map((f) => f.pid);
}

/** Find and end the orphans; returns the pids that were ended. */
export async function sweepOrphans(
  platform: TdPlatform,
  runner: CommandRunner,
  input: OrphanSweepInput,
  kill: (pid: number, signal: NodeJS.Signals) => void = (pid, signal) =>
    process.kill(pid, signal),
): Promise<number[]> {
  const pids = input.ptys.filter((p) => Number.isInteger(p) && p > 1);
  if (pids.length === 0 || platform === 'linux') return [];
  let facts: ProcessFacts[];
  try {
    if (platform === 'macos') {
      const r = await runner.run(
        ['ps', '-o', 'pid=,ppid=,pgid=,comm=', '-p', pids.join(',')],
        { timeoutMs: 5000 },
      );
      facts = parsePsFacts(r.stdout);
    } else {
      const r = await runner.run(
        ['powershell.exe', ...powershellArgs(WINDOWS_FACTS_SCRIPT)],
        { env: { TD_PIDS: pids.join(',') }, timeoutMs: 30_000 },
      );
      if (r.code !== 0 || r.error) return [];
      facts = parseWindowsFacts(r.stdout);
    }
  } catch {
    return [];
  }
  const orphans = orphansOf(platform, { ...input, ptys: pids }, facts);
  for (const pid of orphans) {
    if (platform === 'windows') {
      await runner.run(['taskkill', '/T', '/F', '/PID', String(pid)], {
        timeoutMs: 10_000,
      });
    } else {
      try {
        // script's process group; closing its pty then hangs up the shell.
        kill(-pid, 'SIGHUP');
      } catch {
        // Already gone.
      }
    }
  }
  return orphans;
}
