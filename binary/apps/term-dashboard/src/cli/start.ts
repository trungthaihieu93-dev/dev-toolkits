import { createApp } from '../server/app';
import {
  SIGNAL_EXIT_CODES,
  type CleanupRegistry,
  type SignalSource,
} from '../server/cleanup';
import type { AccessPolicy } from '../server/guard';
import {
  findRunningInstance,
  readInstanceFile,
  removeInstanceFile,
  requestLaunchCode,
  writeInstanceFile,
  type InstanceInfo,
} from '../server/instance';
import {
  createWebSocketServer,
  LOOPBACK,
  listen,
  PortInUseError,
  type RunningServer,
} from '../server/listen';
import type { PeerOwnerProbe } from '../server/peer-owner';
import type { Services } from '../server/services';
import { createSessionStore, LAUNCH_CODE_TTL_MS } from '../server/session';

export interface TextSink {
  write(chunk: string): unknown;
}

export interface StartOptions {
  port: number;
  open: boolean;
  /** Vite dev server origin, accepted alongside the server's own origin. */
  devOrigin?: URL;
}

export interface StartDeps {
  out: TextSink;
  err: TextSink;
  /** POSIX uid (root is refused; owns the instance file); null on Windows. */
  uid: number | null;
  /** Owner id the peer check admits: the uid as text, or the Windows SID. */
  owner: string;
  /** Windows: the process token is elevated (refused, like root). */
  elevated?: boolean;
  /** Owner of each client socket; defaults to the Linux `/proc` lookup. */
  peerOwner?: PeerOwnerProbe;
  /**
   * Ends terminals a crashed td left behind (macOS, Windows). When set, td
   * also records its terminal pids in the instance file for the next td.
   */
  sweepOrphans?: (stale: {
    tdPid: number;
    ptys: number[];
  }) => Promise<number[]>;
  /**
   * How long to wait for a running td to answer (2 s when unset). Each new
   * connection to td waits for its peer-owner check, which takes about 2 s
   * on Windows (a PowerShell run).
   */
  probeTimeoutMs?: number;
  pid: number;
  version: string;
  instanceFile: string;
  webRoot: string | null;
  fetch: typeof fetch;
  isAlive: (pid: number) => boolean;
  /** Whether a graphical session exists to open a browser in. */
  canOpenBrowser: boolean;
  openUrl: (url: string) => void;
  signals: SignalSource;
  cleanups: CleanupRegistry;
  /** Called on a second signal while shutdown is still running. */
  forceExit: (code: number) => void;
  /** Builds the backend services; without it only the server shell runs. */
  createServices?: () => Services;
}

export const EXIT = { ok: 0, error: 1, usage: 2 } as const;

export function launchUrl(origin: string, code: string): string {
  return `${origin}/#c=${code}`;
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * A stale instance file (its td is gone) may list terminals that td left
 * running when it died without its exit handlers; end them. Never fails
 * the start.
 */
async function sweepStale(deps: StartDeps): Promise<void> {
  if (!deps.sweepOrphans) return;
  try {
    const stale = await readInstanceFile(deps.instanceFile, deps.uid);
    if (!stale?.ptys?.length || deps.isAlive(stale.pid)) return;
    const ended = await deps.sweepOrphans({
      tdPid: stale.pid,
      ptys: stale.ptys,
    });
    if (ended.length > 0) {
      deps.err.write(
        `td: ended ${ended.length} terminal process(es) left by a td that stopped unexpectedly\n`,
      );
    }
  } catch (error) {
    deps.err.write(
      `td: could not check for leftover terminals: ${message(error)}\n`,
    );
  }
}

/**
 * Start the dashboard server, or hand over to the instance that is already
 * running. Resolves with the exit code once the server has shut down (on
 * SIGINT, SIGTERM or SIGHUP) or immediately when nothing was started.
 */
export async function startServer(
  opts: StartOptions,
  deps: StartDeps,
): Promise<number> {
  const { out, err } = deps;
  if (deps.uid === 0) {
    err.write(
      'td: refusing to start the server as root; run td as your normal user\n',
    );
    return EXIT.error;
  }
  if (deps.elevated) {
    err.write(
      'td: refusing to start the server as Administrator (elevated); run td from a normal, non-elevated terminal\n',
    );
    return EXIT.error;
  }

  const open = (url: string) => {
    if (opts.open && deps.canOpenBrowser) deps.openUrl(url);
  };

  const running = await findRunningInstance(deps.instanceFile, {
    ...deps,
    ...(deps.probeTimeoutMs ? { timeoutMs: deps.probeTimeoutMs } : {}),
  });
  if (running) {
    try {
      const code = await requestLaunchCode(
        running,
        deps.fetch,
        deps.probeTimeoutMs,
      );
      const url = launchUrl(`http://${LOOPBACK}:${running.port}`, code);
      out.write(`td already running (pid ${running.pid})\n${url}\n`);
      open(url);
      return EXIT.ok;
    } catch (error) {
      err.write(
        `td: could not reach the running instance: ${message(error)}\n`,
      );
      return EXIT.error;
    }
  }
  await sweepStale(deps);

  let boundPort = opts.port;
  const policy: AccessPolicy = {
    port: () => boundPort,
    devOrigin: opts.devOrigin,
  };
  const session = createSessionStore();
  const services = deps.createServices?.();
  const app = createApp({
    session,
    policy,
    version: deps.version,
    pid: deps.pid,
    webRoot: deps.webRoot,
    services,
    notice: (line) => err.write(`${line}\n`),
  });

  const refusedOwners = new Set<string>();
  const ownerKind = deps.uid === null ? 'SID' : 'uid';
  let server: RunningServer;
  try {
    server = await listen(app.fetch, opts.port, {
      websocket: services ? createWebSocketServer() : undefined,
      peer: {
        owner: deps.owner,
        ...(deps.peerOwner ? { peerOwner: deps.peerOwner } : {}),
        onRefused: (owner) => {
          // One line per foreign owner, so a flood cannot fill the terminal.
          const key = owner ?? 'unknown';
          if (refusedOwners.has(key)) return;
          refusedOwners.add(key);
          err.write(
            `td: refused a connection from ${owner === null ? 'a socket whose owner could not be found' : `another local user (${ownerKind} ${owner})`}; further ones are refused silently\n`,
          );
        },
      },
    });
  } catch (error) {
    if (error instanceof PortInUseError) {
      err.write(
        `td: port ${error.port} is in use by another program; choose one with --port <n> (0 picks a free port)\n`,
      );
    } else {
      err.write(`td: could not start the server: ${message(error)}\n`);
    }
    return EXIT.error;
  }
  boundPort = server.port;

  const instance: InstanceInfo = {
    port: boundPort,
    pid: deps.pid,
    instanceSecret: session.instanceSecret,
  };
  try {
    await writeInstanceFile(deps.instanceFile, instance);
  } catch (error) {
    await server.close();
    err.write(`td: could not write ${deps.instanceFile}: ${message(error)}\n`);
    return EXIT.error;
  }
  // Writes are chained: each one replaces the file with the latest pids.
  let recording = true;
  let writing = Promise.resolve();
  if (services && deps.sweepOrphans) {
    services.pty.onSessionsChanged((ptys) => {
      if (!recording) return;
      writing = writing
        .then(() => writeInstanceFile(deps.instanceFile, { ...instance, ptys }))
        .catch((error: unknown) => {
          err.write(
            `td: could not record terminals in ${deps.instanceFile}: ${message(error)}\n`,
          );
        });
    });
  }
  // Runs last: a pid write queued while terminals closed must not
  // recreate the file after it was removed.
  deps.cleanups.register(async () => {
    recording = false;
    await writing;
    await removeInstanceFile(deps.instanceFile, deps.pid, deps.uid);
  });
  deps.cleanups.register(() => server.close());
  // Registered last, so it runs first: terminals end before the server stops.
  if (services) deps.cleanups.register(() => services.close());

  const origin = opts.devOrigin?.origin ?? `http://${LOOPBACK}:${boundPort}`;
  const url = launchUrl(origin, session.mintLaunchCode());
  out.write(
    [
      `td ${deps.version} listening on http://${LOOPBACK}:${boundPort}`,
      `Open: ${url}`,
      `(single-use link, valid ${LAUNCH_CODE_TTL_MS / 1000} s; run td again for a new one)`,
      'Press Ctrl+C to stop.',
      '',
    ].join('\n'),
  );
  open(url);

  return new Promise<number>((resolve) => {
    let stopping = false;
    const unsubscribe = deps.signals((signal) => {
      const code = SIGNAL_EXIT_CODES[signal];
      if (stopping) {
        deps.forceExit(code);
        return;
      }
      stopping = true;
      err.write(`\ntd: ${signal}, shutting down\n`);
      void deps.cleanups.runAll().finally(() => {
        unsubscribe();
        resolve(code);
      });
    });
  });
}
