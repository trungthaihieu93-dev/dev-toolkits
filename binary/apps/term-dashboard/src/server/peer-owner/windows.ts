import { powershellArgs } from '@dev-toolchain/core';
import type { CommandRunner } from '../../exec/command-runner';
import {
  findPeerOwner,
  type Endpoint,
  type PeerOwnerProbe,
  type SocketRow,
} from './endpoint';

/**
 * Every TCP socket whose local port is the client port, with the SID of the
 * process that owns it (`Win32_Process.GetOwnerSid`). The port arrives in
 * `TD_CLIENT_PORT`, never interpolated. Another user's process yields no
 * SID without administrator rights, which refuses it.
 */
export const WINDOWS_PEER_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  '$port = [int]$env:TD_CLIENT_PORT',
  '$rows = @(Get-NetTCPConnection -LocalPort $port -ErrorAction SilentlyContinue | ForEach-Object {',
  '  [pscustomobject]@{',
  '    localAddress = [string]$_.LocalAddress',
  '    localPort = [int]$_.LocalPort',
  '    remoteAddress = [string]$_.RemoteAddress',
  '    remotePort = [int]$_.RemotePort',
  '    pid = [int]$_.OwningProcess',
  '  }',
  '})',
  '$owners = @($rows | Select-Object -ExpandProperty pid -Unique | ForEach-Object {',
  '  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $([int]$_)"',
  '  if ($process) {',
  '    $sid = (Invoke-CimMethod -InputObject $process -MethodName GetOwnerSid).Sid',
  '    [pscustomobject]@{ pid = [int]$_; sid = [string]$sid }',
  '  }',
  '})',
  'ConvertTo-Json -Compress -Depth 3 -InputObject ([pscustomobject]@{ rows = $rows; owners = $owners })',
].join('\n');

const asArray = (v: unknown): unknown[] =>
  Array.isArray(v) ? v : v === null || v === undefined ? [] : [v];

const isPort = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) > 0 && (v as number) < 65536;

/**
 * Rows of the script's JSON. A row whose process has no readable SID gets
 * a null owner; malformed rows are skipped. Throws on output that is not
 * the expected JSON at all.
 */
export function parseWindowsPeerJson(stdout: string): SocketRow[] {
  const data = JSON.parse(stdout.trim()) as Record<string, unknown> | null;
  if (typeof data !== 'object' || data === null) {
    throw new Error('unexpected peer query output');
  }
  const sids = new Map<number, string>();
  for (const o of asArray(data['owners'])) {
    const { pid, sid } = (o ?? {}) as Record<string, unknown>;
    if (
      Number.isInteger(pid) &&
      typeof sid === 'string' &&
      /^S-1-[\d-]+$/.test(sid)
    ) {
      sids.set(pid as number, sid);
    }
  }
  const rows: SocketRow[] = [];
  for (const r of asArray(data['rows'])) {
    const { localAddress, localPort, remoteAddress, remotePort, pid } = (r ??
      {}) as Record<string, unknown>;
    if (
      typeof localAddress !== 'string' ||
      typeof remoteAddress !== 'string' ||
      !isPort(localPort) ||
      !isPort(remotePort) ||
      !Number.isInteger(pid)
    ) {
      continue;
    }
    rows.push({
      local: { address: localAddress, port: localPort },
      remote: { address: remoteAddress, port: remotePort },
      owner: sids.get(pid as number) ?? null,
    });
  }
  return rows;
}

/** The Windows `PeerOwnerProbe`: the owner SID of the client socket. */
export function windowsPeerOwner(runner: CommandRunner): PeerOwnerProbe {
  const argv = ['powershell.exe', ...powershellArgs(WINDOWS_PEER_SCRIPT)];
  return async (client: Endpoint, server: Endpoint) => {
    try {
      if (!isPort(client.port)) return null;
      const r = await runner.run(argv, {
        env: { TD_CLIENT_PORT: String(client.port) },
        timeoutMs: 20_000,
      });
      if (r.error || r.code !== 0) return null;
      return findPeerOwner(parseWindowsPeerJson(r.stdout), client, server);
    } catch {
      return null;
    }
  };
}
