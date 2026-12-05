import { createServer, connect, type AddressInfo, type Socket } from 'node:net';
import { createActivityBus } from '../../exec/activity-bus';
import {
  ProcessCommandRunner,
  RecordingCommandRunner,
} from '../../exec/command-runner';
import { processIdentity } from '../../system/identity';
import { isPeerAllowed } from './endpoint';
import { parseWindowsPeerJson, windowsPeerOwner } from './windows';

const ME = 'S-1-5-21-2845885195-681794390-1385183575-1000';
const OTHER = 'S-1-5-21-2845885195-681794390-1385183575-1001';
const server = { address: '127.0.0.1', port: 62758 };
const client = { address: '127.0.0.1', port: 62759 };

/**
 * Captured on Windows 11 with Windows PowerShell 5.1: the client socket is
 * listed twice, once bound (0.0.0.0, no remote end) and once connected.
 */
const CAPTURED = JSON.stringify({
  rows: [
    {
      localAddress: '0.0.0.0',
      localPort: 62759,
      remoteAddress: '0.0.0.0',
      remotePort: 0,
      pid: 22524,
    },
    {
      localAddress: '127.0.0.1',
      localPort: 62759,
      remoteAddress: '127.0.0.1',
      remotePort: 62758,
      pid: 22524,
    },
  ],
  owners: [{ pid: 22524, sid: ME }],
});

describe('parseWindowsPeerJson', () => {
  it('reads the rows with the SID of their process', () => {
    expect(parseWindowsPeerJson(CAPTURED)).toEqual([
      // remotePort 0 is not a port: the bound row is skipped.
      { local: client, remote: server, owner: ME },
    ]);
  });

  it('accepts single objects where PowerShell drops the array', () => {
    const single = JSON.stringify({
      rows: {
        localAddress: '127.0.0.1',
        localPort: 62759,
        remoteAddress: '127.0.0.1',
        remotePort: 62758,
        pid: 7,
      },
      owners: { pid: 7, sid: OTHER },
    });
    expect(parseWindowsPeerJson(single)).toEqual([
      { local: client, remote: server, owner: OTHER },
    ]);
  });

  it('gives a row without a readable SID no owner, and throws on junk', () => {
    const noSid = JSON.stringify({
      rows: [
        {
          localAddress: '127.0.0.1',
          localPort: 62759,
          remoteAddress: '127.0.0.1',
          remotePort: 62758,
          pid: 7,
        },
      ],
      owners: [{ pid: 7, sid: '' }],
    });
    expect(parseWindowsPeerJson(noSid)[0].owner).toBeNull();
    expect(() => parseWindowsPeerJson('#< CLIXML')).toThrow();
  });
});

describe('windowsPeerOwner', () => {
  const probe = (stdout: string, code = 0) => {
    const runner = new RecordingCommandRunner(() => ({ stdout, code }));
    return { runner, check: windowsPeerOwner(runner) };
  };

  it('passes the port in the environment and finds the client SID', async () => {
    const { runner, check } = probe(CAPTURED);
    const owner = await check(client, server);
    expect(owner).toBe(ME);
    expect(isPeerAllowed(owner, ME)).toBe(true);
    const call = runner.calls[0];
    expect(call.argv[0]).toBe('powershell.exe');
    expect(call.argv.join(' ')).not.toContain('62759');
    expect(call.opts.env).toEqual({ TD_CLIENT_PORT: '62759' });
  });

  it("never matches td's own accepted socket", async () => {
    // td's accepted end: local = server, remote = client.
    const own = JSON.stringify({
      rows: [
        {
          localAddress: '127.0.0.1',
          localPort: 62758,
          remoteAddress: '127.0.0.1',
          remotePort: 62759,
          pid: 1,
        },
      ],
      owners: [{ pid: 1, sid: ME }],
    });
    expect(await probe(own).check(client, server)).toBeNull();
  });

  it('refuses a reused port that matches twice', async () => {
    const twice = JSON.stringify({
      rows: [
        {
          localAddress: '127.0.0.1',
          localPort: 62759,
          remoteAddress: '127.0.0.1',
          remotePort: 62758,
          pid: 1,
        },
        {
          localAddress: '127.0.0.1',
          localPort: 62759,
          remoteAddress: '127.0.0.1',
          remotePort: 62758,
          pid: 2,
        },
      ],
      owners: [
        { pid: 1, sid: ME },
        { pid: 2, sid: ME },
      ],
    });
    expect(await probe(twice).check(client, server)).toBeNull();
  });

  it("reports another user's SID, which is not allowed", async () => {
    const owner = await probe(CAPTURED.replace(ME, OTHER)).check(
      client,
      server,
    );
    expect(owner).toBe(OTHER);
    expect(isPeerAllowed(owner, ME)).toBe(false);
  });

  it('fails closed on a failed query or unreadable output', async () => {
    expect(await probe(CAPTURED, 1).check(client, server)).toBeNull();
    expect(await probe('not json').check(client, server)).toBeNull();
    expect(
      await probe('{"rows":[],"owners":[]}').check(client, server),
    ).toBeNull();
  });
});

describe.runIf(process.platform === 'win32')(
  'windowsPeerOwner on this PC',
  () => {
    it('finds the SID of a real loopback client, equal to td’s own', async () => {
      const runner = new ProcessCommandRunner(createActivityBus());
      const me = await processIdentity('windows', runner);
      const srv = createServer();
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
      const port = (srv.address() as AddressInfo).port;
      const accepted = new Promise<Socket>((r) => srv.once('connection', r));
      const sock = connect(port, '127.0.0.1');
      const s = await accepted;
      try {
        const owner = await windowsPeerOwner(runner)(
          { address: s.remoteAddress as string, port: s.remotePort as number },
          { address: s.localAddress as string, port: s.localPort as number },
        );
        expect(owner).toBe(me.owner);
        expect(isPeerAllowed(owner, me.owner)).toBe(true);
      } finally {
        sock.destroy();
        s.destroy();
        srv.close();
      }
    }, 60_000);
  },
);
