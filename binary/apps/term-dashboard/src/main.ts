import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };
import { openBrowser } from './cli/open-browser';
import { run } from './cli/program';
import { startServer } from './cli/start';
import { createActivityBus } from './exec/activity-bus';
import { ProcessCommandRunner } from './exec/command-runner';
import { sweepOrphans } from './pty/orphan-sweep';
import { createCleanupRegistry, processSignals } from './server/cleanup';
import { instanceFilePath, isProcessAlive } from './server/instance';
import { peerOwnerProbe } from './server/peer-owner';
import { createServices } from './server/services';
import { processIdentity } from './system/identity';
import { currentPlatform } from './system/platform';

/** Grace period for cleanups before the process is forced down. */
const SHUTDOWN_GRACE_MS = 5000;

/**
 * Commands td runs for itself (who it is, the peer check on every
 * connection, the orphan sweep) go through their own runner, so they do not
 * fill the activity panel with one entry per connection.
 */
const internalRunner = () =>
  new ProcessCommandRunner(createActivityBus(), process.env);

/**
 * The Windows Documents folder: `TD_DOCUMENTS_DIR` when it is an absolute
 * path (sandboxed testing, so a test td never sees the real PowerShell
 * profiles), else what the shell folder API reported.
 */
function documentsFolder(resolved: string | null): string | null {
  const override = process.env['TD_DOCUMENTS_DIR'];
  return override && isAbsolute(override) ? override : resolved;
}

/** A graphical session to open a browser in (always one on macOS and Windows). */
function canOpenBrowser(platform: ReturnType<typeof currentPlatform>): boolean {
  if (platform !== 'linux') return true;
  return Boolean(process.env['DISPLAY'] || process.env['WAYLAND_DISPLAY']);
}

run(process.argv.slice(2), {
  out: process.stdout,
  err: process.stderr,
  start: async (opts) => {
    const platform = currentPlatform();
    const runner = internalRunner();
    const identity = await processIdentity(platform, runner);
    return startServer(opts, {
      out: process.stdout,
      err: process.stderr,
      uid: identity.uid,
      owner: identity.owner,
      elevated: platform === 'windows' && identity.privileged,
      peerOwner: peerOwnerProbe(platform, runner),
      ...(platform === 'linux'
        ? {}
        : {
            sweepOrphans: (stale: { tdPid: number; ptys: number[] }) =>
              sweepOrphans(platform, runner, stale),
          }),
      // The running td checks the owner of each probe connection first.
      ...(platform === 'windows' ? { probeTimeoutMs: 15_000 } : {}),
      pid: process.pid,
      version: pkg.version,
      instanceFile: instanceFilePath(process.env, homedir(), platform),
      // The built web UI sits in web/ next to main.js.
      webRoot: fileURLToPath(new URL('./web/', import.meta.url)),
      fetch: globalThis.fetch,
      isAlive: isProcessAlive,
      canOpenBrowser: canOpenBrowser(platform),
      openUrl: (url) => openBrowser(url, process.stderr),
      signals: processSignals,
      cleanups: createCleanupRegistry(),
      forceExit: (code) => process.exit(code),
      createServices: () =>
        createServices({
          env: process.env,
          home: homedir(),
          platform,
          documents: documentsFolder(identity.documents),
        }),
    });
  },
})
  .then((code) => {
    process.exitCode = code;
    // Lingering handles (keep-alive sockets, children) must not keep td alive
    // after shutdown.
    setTimeout(() => process.exit(code), SHUTDOWN_GRACE_MS).unref();
  })
  .catch((error: unknown) => {
    console.error(
      `td: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
