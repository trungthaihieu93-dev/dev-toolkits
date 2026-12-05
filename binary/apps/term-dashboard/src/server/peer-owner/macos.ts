import type { CommandRunner } from '../../exec/command-runner';
import {
  findPeerOwner,
  type Endpoint,
  type PeerOwnerProbe,
  type SocketRow,
} from './endpoint';

/**
 * `lsof` lists every TCP socket with an end on the client port, in field
 * output (`-F`): `p<pid>` and `u<uid>` start a process, then `f<fd>` and
 * `n<local>-><remote>` for each socket. `-n -P` keep addresses and ports
 * numeric, `-w` drops warnings. On macOS lsof sees only the sockets of
 * processes it may inspect, so another user's client is simply not listed,
 * which refuses it.
 */
export function lsofArgv(clientPort: number): string[] {
  if (!Number.isInteger(clientPort) || clientPort < 1 || clientPort > 65535) {
    throw new Error(`invalid port ${clientPort}`);
  }
  return ['lsof', '-n', '-P', '-w', `-iTCP:${clientPort}`, '-F', 'pun'];
}

/** `127.0.0.1:52000` or `[::1]:52000` → endpoint. */
function parseEndpoint(text: string): Endpoint | null {
  const at = text.lastIndexOf(':');
  if (at <= 0) return null;
  const port = Number(text.slice(at + 1));
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const address = text.slice(0, at).replace(/^\[(.*)\]$/, '$1');
  return address === '' || address === '*' ? null : { address, port };
}

/** Rows of `lsof -F pun` output; listening sockets and malformed lines are skipped. */
export function parseLsof(text: string): SocketRow[] {
  const rows: SocketRow[] = [];
  let uid: string | null = null;
  for (const line of text.split('\n')) {
    const field = line[0];
    const value = line.slice(1).trim();
    if (field === 'p') {
      uid = null; // a new process: its uid line follows
    } else if (field === 'u') {
      uid = /^\d+$/.test(value) ? value : null;
    } else if (field === 'n') {
      const [local, remote, ...rest] = value.split('->');
      if (remote === undefined || rest.length > 0) continue;
      const l = parseEndpoint(local);
      const r = parseEndpoint(remote);
      if (l && r) rows.push({ local: l, remote: r, owner: uid });
    }
  }
  return rows;
}

/** The macOS `PeerOwnerProbe`: the uid (as text) from `lsof`. */
export function macosPeerOwner(runner: CommandRunner): PeerOwnerProbe {
  return async (client, server) => {
    try {
      const r = await runner.run(lsofArgv(client.port), { timeoutMs: 10_000 });
      // lsof exits 1 when it found nothing; that is "no row" too.
      if (r.error || (r.code !== 0 && r.code !== 1)) return null;
      return findPeerOwner(parseLsof(r.stdout), client, server);
    } catch {
      return null;
    }
  };
}
