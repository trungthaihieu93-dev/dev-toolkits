import { isIPv4 } from 'node:net';

/** One end of a TCP connection. */
export interface Endpoint {
  address: string;
  port: number;
}

/** A socket as an OS table lists it, with its owner (uid or SID). */
export interface SocketRow {
  local: Endpoint;
  remote: Endpoint;
  /** Opaque owner id; null when the table did not say. */
  owner: string | null;
}

/**
 * Owner of the client end of a connection, or null when it cannot be told.
 * Every implementation fails closed: an error or an ambiguous answer is null.
 */
export type PeerOwnerProbe = (
  client: Endpoint,
  server: Endpoint,
) => Promise<string | null>;

/**
 * Address text in one canonical form: dotted IPv4 (IPv4-mapped IPv6 is
 * unwrapped) or compressed lower-case IPv6.
 */
export function canonicalAddress(address: string): string | null {
  const bare = address.replace(/^\[(.*)\]$/, '$1');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (mapped) return mapped[1];
  if (isIPv4(bare)) return bare;
  try {
    return new URL(`http://[${bare}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
}

export const sameEndpoint = (a: Endpoint, b: Endpoint) =>
  a.port === b.port &&
  canonicalAddress(a.address) !== null &&
  canonicalAddress(a.address) === canonicalAddress(b.address);

/**
 * Owner of the socket on the client side of a loopback connection: the one
 * row whose local end is the client and whose remote end is td's server.
 * td's own accepted socket (local end = the server) never matches. No row,
 * or more than one (a reused port seen twice), is null.
 */
export function findPeerOwner(
  rows: readonly SocketRow[],
  client: Endpoint,
  server: Endpoint,
): string | null {
  const matches = rows.filter(
    (r) => sameEndpoint(r.local, client) && sameEndpoint(r.remote, server),
  );
  return matches.length === 1 ? matches[0].owner : null;
}

/** A connection is accepted only when its peer is known to be `own`. */
export const isPeerAllowed = (peer: string | null, own: string) =>
  peer !== null && own !== '' && peer === own;
