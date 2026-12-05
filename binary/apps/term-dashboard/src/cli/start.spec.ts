import { createServer } from 'node:net';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCleanupRegistry, type ShutdownSignal } from '../server/cleanup';
import {
  isProcessAlive,
  readInstanceFile,
  writeInstanceFile,
} from '../server/instance';
import { startServer, type StartDeps, type StartOptions } from './start';

const windows = process.platform === 'win32';
/** POSIX uid (never root, which td refuses); null on Windows, as in main.ts. */
const uid = windows ? null : process.getuid?.() || 1000;
const owner = String(uid ?? 'S-1-5-21-1-2-3-1000');

function harness(dir: string, overrides: Partial<StartDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  let emit: ((signal: ShutdownSignal) => void) | null = null;
  const openUrl = vi.fn();
  const forceExit = vi.fn();
  const deps: StartDeps = {
    out: { write: (s) => out.push(s) },
    err: { write: (s) => err.push(s) },
    uid,
    owner,
    // The peer check itself is covered by listen.spec and peer-owner specs.
    peerOwner: async () => owner,
    pid: process.pid,
    version: '1.2.3',
    instanceFile: join(dir, 'term-dashboard', 'instance.json'),
    webRoot: null,
    fetch: globalThis.fetch,
    isAlive: isProcessAlive,
    canOpenBrowser: true,
    openUrl,
    signals: (listener) => {
      emit = listener;
      return () => {
        emit = null;
      };
    },
    cleanups: createCleanupRegistry(),
    forceExit,
    ...overrides,
  };
  return {
    deps,
    out,
    err,
    openUrl,
    forceExit,
    signal: (s: ShutdownSignal) => {
      if (!emit) throw new Error('no signal listener');
      emit(s);
    },
  };
}

const opts: StartOptions = { port: 0, open: true };

/** Resolves once `pred` holds, polling every 10 ms. */
async function until(pred: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const launchUrl = (text: string) => {
  const match = /(http:\/\/127\.0\.0\.1:(\d+))\/#c=([A-Za-z0-9_-]+)/.exec(text);
  if (!match) throw new Error(`no launch URL in: ${text}`);
  return { origin: match[1], port: Number(match[2]), code: match[3] };
};

describe('startServer', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'td-start-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('refuses to start as root', async () => {
    const h = harness(dir, { uid: 0 });
    expect(await startServer(opts, h.deps)).toBe(1);
    expect(h.err.join('')).toContain('refusing to start the server as root');
  });

  it('refuses to start with an elevated Windows token', async () => {
    const h = harness(dir, { uid: null, elevated: true });
    expect(await startServer(opts, h.deps)).toBe(1);
    expect(h.err.join('')).toContain('as Administrator (elevated)');
  });

  it("sweeps a dead td's terminals, then records its own", async () => {
    const file = join(dir, 'term-dashboard', 'instance.json');
    await writeInstanceFile(file, {
      port: 1,
      pid: 999_999_999,
      instanceSecret: 'x'.repeat(32),
      ptys: [4242, 4343],
    });
    const sweep = vi.fn(async () => [4242]);
    const h = harness(dir, {
      sweepOrphans: sweep,
      isAlive: (pid) => pid === process.pid,
    });
    const exit = startServer({ port: 0, open: false }, h.deps);
    await until(() => h.out.join('').includes('#c='));
    expect(sweep).toHaveBeenCalledWith({
      tdPid: 999_999_999,
      ptys: [4242, 4343],
    });
    expect(h.err.join('')).toContain('ended 1 terminal process(es)');
    h.signal('SIGINT');
    await exit;
    expect(await readInstanceFile(file, uid)).toBeNull();
  });

  it('does not sweep while the recorded td is still alive', async () => {
    const file = join(dir, 'term-dashboard', 'instance.json');
    await writeInstanceFile(file, {
      port: 1,
      pid: process.pid,
      instanceSecret: 'x'.repeat(32),
      ptys: [4242],
    });
    const sweep = vi.fn(async () => []);
    // The recorded td is "alive" but does not answer: not ours to clean up.
    const h = harness(dir, {
      sweepOrphans: sweep,
      fetch: async () => new Response('', { status: 500 }),
    });
    const exit = startServer({ port: 0, open: false }, h.deps);
    await until(() => h.out.join('').includes('#c='));
    expect(sweep).not.toHaveBeenCalled();
    h.signal('SIGINT');
    await exit;
  });

  it('serves, writes the instance file, is reused, and cleans up on a signal', async () => {
    const first = harness(dir);
    const exit = startServer(opts, first.deps);
    await until(() => first.out.join('').includes('#c='));

    const { origin, port, code } = launchUrl(first.out.join(''));
    expect(first.openUrl).toHaveBeenCalledWith(`${origin}/#c=${code}`);
    const instance = await readInstanceFile(
      first.deps.instanceFile,
      first.deps.uid,
    );
    expect(instance).toMatchObject({ port, pid: process.pid });
    if (!windows) {
      expect((await stat(first.deps.instanceFile)).mode & 0o777).toBe(0o600);
    }

    const health = await fetch(`${origin}/api/health`);
    expect(await health.json()).toEqual({
      app: 'term-dashboard',
      version: '1.2.3',
      pid: process.pid,
    });
    expect((await fetch(`${origin}/api/settings`)).status).toBe(401);
    const session = await fetch(`${origin}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    expect(session.status).toBe(200);
    const { token } = (await session.json()) as { token: string };
    const notices = first.err.join('');
    expect(notices).toMatch(/launch link used/);
    expect(notices).not.toContain(code);
    expect(notices).not.toContain(token);

    // A second td reuses the first one and exits 0.
    const second = harness(dir);
    expect(await startServer(opts, second.deps)).toBe(0);
    expect(second.out.join('')).toContain(
      `td already running (pid ${process.pid})`,
    );
    const reused = launchUrl(second.out.join(''));
    expect(reused.port).toBe(port);
    expect(second.openUrl).toHaveBeenCalledOnce();

    first.signal('SIGTERM');
    expect(await exit).toBe(143);
    expect(
      await readInstanceFile(first.deps.instanceFile, first.deps.uid),
    ).toBeNull();
    await expect(fetch(`${origin}/api/health`)).rejects.toThrow();
  });

  it('forces exit on a second signal during shutdown', async () => {
    const cleanups = createCleanupRegistry();
    let release: () => void = () => undefined;
    const h = harness(dir, { cleanups });
    const exit = startServer(opts, h.deps);
    await until(() => h.out.join('').includes('#c='));
    cleanups.register(() => new Promise<void>((r) => (release = r)));
    h.signal('SIGINT');
    h.signal('SIGINT');
    expect(h.forceExit).toHaveBeenCalledWith(130);
    release();
    expect(await exit).toBe(130);
  });

  it('does not open a browser with --no-open or without a display', async () => {
    for (const [open, canOpenBrowser] of [
      [false, true],
      [true, false],
    ] as const) {
      const h = harness(dir, { canOpenBrowser });
      const exit = startServer({ port: 0, open }, h.deps);
      await until(() => h.out.join('').includes('#c='));
      expect(h.openUrl).not.toHaveBeenCalled();
      h.signal('SIGINT');
      await exit;
    }
  });

  it('prints the launch URL on the dev origin', async () => {
    const h = harness(dir);
    const exit = startServer(
      { port: 0, open: false, devOrigin: new URL('http://localhost:5173') },
      h.deps,
    );
    await until(() => h.out.join('').includes('#c='));
    expect(h.out.join('')).toMatch(
      /Open: http:\/\/localhost:5173\/#c=[A-Za-z0-9_-]+/,
    );
    h.signal('SIGHUP');
    expect(await exit).toBe(129);
  });

  it('exits 1 naming the port when it is taken', async () => {
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', r));
    const port = (blocker.address() as { port: number }).port;
    try {
      const h = harness(dir);
      expect(await startServer({ port, open: false }, h.deps)).toBe(1);
      expect(h.err.join('')).toContain(`port ${port} is in use`);
      expect(h.err.join('')).toContain('--port');
    } finally {
      await new Promise((r) => blocker.close(r));
    }
  });
});
