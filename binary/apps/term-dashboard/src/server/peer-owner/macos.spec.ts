import { createServer, connect, type AddressInfo, type Socket } from 'node:net';
import { createActivityBus } from '../../exec/activity-bus';
import {
  ProcessCommandRunner,
  RecordingCommandRunner,
} from '../../exec/command-runner';
import { isPeerAllowed } from './endpoint';
import { lsofArgv, macosPeerOwner, parseLsof } from './macos';

const server = { address: '127.0.0.1', port: 4777 };
const client = { address: '127.0.0.1', port: 54321 };

/** `lsof -n -P -w -iTCP:54321 -F pun` with a browser (uid 501) connected to td. */
const LSOF = [
  'p812',
  'u501',
  'f27',
  'n127.0.0.1:54321->127.0.0.1:4777',
  // td's own accepted end of the same connection: local is the server.
  'p990',
  'u501',
  'f31',
  'n127.0.0.1:4777->127.0.0.1:54321',
  // A listening socket on the port has no remote end.
  'p991',
  'u0',
  'f5',
  'n*:54321',
  '',
].join('\n');

describe('parseLsof', () => {
  it('reads every connected socket with the uid of its process', () => {
    expect(parseLsof(LSOF)).toEqual([
      { local: client, remote: server, owner: '501' },
      { local: server, remote: client, owner: '501' },
    ]);
  });

  it('reads IPv6 endpoints and skips malformed lines', () => {
    const text = 'p1\nu501\nf3\nn[::1]:54321->[::1]:4777\nnjunk->\nxyz\n';
    expect(parseLsof(text)).toEqual([
      {
        local: { address: '::1', port: 54321 },
        remote: { address: '::1', port: 4777 },
        owner: '501',
      },
    ]);
  });
});

describe('macosPeerOwner', () => {
  const probe = (stdout: string, code = 0) => {
    const runner = new RecordingCommandRunner(() => ({ stdout, code }));
    return { runner, check: macosPeerOwner(runner) };
  };

  it('finds the client end, not td’s own accepted socket', async () => {
    const { runner, check } = probe(LSOF);
    const owner = await check(client, server);
    expect(owner).toBe('501');
    expect(isPeerAllowed(owner, '501')).toBe(true);
    expect(runner.calls[0].argv).toEqual(lsofArgv(54321));
  });

  it("refuses when only td's own socket is visible (another user's client)", async () => {
    const own = LSOF.split('\n').slice(4).join('\n');
    expect(await probe(own).check(client, server)).toBeNull();
  });

  it('refuses a reused port that matches twice', async () => {
    const twice = `${LSOF}p813\nu502\nf9\nn127.0.0.1:54321->127.0.0.1:4777\n`;
    expect(await probe(twice).check(client, server)).toBeNull();
  });

  it("reports another user's uid, which is not allowed", async () => {
    const other = LSOF.replace('u501', 'u502');
    const owner = await probe(other).check(client, server);
    expect(owner).toBe('502');
    expect(isPeerAllowed(owner, '501')).toBe(false);
  });

  it('fails closed on no output, an error or a missing lsof', async () => {
    expect(await probe('', 1).check(client, server)).toBeNull();
    expect(await probe(LSOF, 2).check(client, server)).toBeNull();
    const missing = new RecordingCommandRunner(() => ({
      code: null,
      error: 'lsof: command not found',
      notFound: true,
    }));
    expect(await macosPeerOwner(missing)(client, server)).toBeNull();
  });

  it('refuses an invalid port without running lsof', () => {
    expect(() => lsofArgv(0)).toThrow('invalid port');
  });
});

describe.runIf(process.platform === 'darwin')(
  'macosPeerOwner on this Mac',
  () => {
    it('finds the uid of a real loopback client', async () => {
      const srv = createServer();
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
      const port = (srv.address() as AddressInfo).port;
      const accepted = new Promise<Socket>((r) => srv.once('connection', r));
      const sock = connect(port, '127.0.0.1');
      const s = await accepted;
      try {
        const owner = await macosPeerOwner(
          new ProcessCommandRunner(createActivityBus()),
        )(
          { address: s.remoteAddress as string, port: s.remotePort as number },
          { address: s.localAddress as string, port: s.localPort as number },
        );
        expect(owner).toBe(String(process.getuid?.()));
      } finally {
        sock.destroy();
        s.destroy();
        srv.close();
      }
    });
  },
);
