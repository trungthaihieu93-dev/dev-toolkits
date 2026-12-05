import { spawn } from 'node:child_process';
import { createActivityBus } from '../exec/activity-bus';
import {
  ProcessCommandRunner,
  RecordingCommandRunner,
} from '../exec/command-runner';
import { haveBinaries, until } from '../testing/sandbox';
import {
  orphansOf,
  parsePsFacts,
  parseWindowsFacts,
  sweepOrphans,
} from './orphan-sweep';

const input = { tdPid: 900, ptys: [950, 951, 952] };

describe('orphansOf', () => {
  it('on Windows, ends only PowerShell whose parent is the dead td', () => {
    const facts = parseWindowsFacts(
      JSON.stringify([
        { pid: 950, ppid: 900, name: 'powershell.exe' },
        { pid: 951, ppid: 900, name: 'notepad.exe' }, // pid reused by another program
        { pid: 952, ppid: 4, name: 'pwsh.exe' }, // pid reused by an unrelated PowerShell
      ]),
    );
    expect(orphansOf('windows', input, facts)).toEqual([950]);
  });

  it('on macOS, ends only an orphaned script that leads its own group', () => {
    const facts = parsePsFacts(
      [
        '  950     1   950 /usr/bin/script',
        '  951     1   951 /bin/zsh', // not script
        '  952   700   952 script', // still has a parent: not an orphan of td
      ].join('\n'),
    );
    expect(orphansOf('macos', input, facts)).toEqual([950]);
  });

  it('ignores pids that were not recorded, and never acts on Linux', () => {
    const facts = [{ pid: 999, ppid: 900, pgid: null, name: 'powershell.exe' }];
    expect(orphansOf('windows', input, facts)).toEqual([]);
    expect(
      orphansOf('linux', input, [
        { pid: 950, ppid: 1, pgid: 950, name: 'script' },
      ]),
    ).toEqual([]);
  });

  it('reads a single Windows object and an empty answer', () => {
    expect(
      parseWindowsFacts('{"pid":1,"ppid":2,"name":"pwsh.exe"}'),
    ).toHaveLength(1);
    expect(parseWindowsFacts('')).toEqual([]);
  });
});

describe('sweepOrphans', () => {
  it('on Windows queries the pids through the environment and kills each tree', async () => {
    const runner = new RecordingCommandRunner((argv) =>
      argv[0] === 'powershell.exe'
        ? { stdout: '[{"pid":950,"ppid":900,"name":"powershell.exe"}]' }
        : { code: 0 },
    );
    expect(await sweepOrphans('windows', runner, input)).toEqual([950]);
    expect(runner.calls[0].opts.env).toEqual({ TD_PIDS: '950,951,952' });
    expect(runner.calls[0].argv.join(' ')).not.toContain('950');
    expect(runner.commands()[1]).toBe('taskkill /T /F /PID 950');
  });

  it("on macOS hangs up script's process group", async () => {
    const runner = new RecordingCommandRunner(() => ({
      stdout: '  950     1   950 script\n',
    }));
    const kill = vi.fn();
    expect(await sweepOrphans('macos', runner, input, kill)).toEqual([950]);
    expect(runner.calls[0].argv).toEqual([
      'ps',
      '-o',
      'pid=,ppid=,pgid=,comm=',
      '-p',
      '950,951,952',
    ]);
    expect(kill).toHaveBeenCalledWith(-950, 'SIGHUP');
  });

  it('does nothing on a failed query, on Linux, or without pids', async () => {
    const failing = new RecordingCommandRunner(() => ({ code: 1 }));
    expect(await sweepOrphans('windows', failing, input)).toEqual([]);
    expect(failing.calls).toHaveLength(1);
    const none = new RecordingCommandRunner();
    expect(await sweepOrphans('linux', none, input)).toEqual([]);
    expect(
      await sweepOrphans('windows', none, { tdPid: 900, ptys: [0, 1] }),
    ).toEqual([]);
    expect(none.calls).toEqual([]);
  });
});

const hasPowerShell =
  process.platform === 'win32' && (await haveBinaries('powershell.exe'));

describe.runIf(hasPowerShell)('sweepOrphans on this PC', () => {
  it('ends a real orphaned PowerShell, and nothing else that was recorded', async () => {
    // A short-lived parent (standing in for a crashed td) starts PowerShell
    // and exits; PowerShell keeps running with the dead parent's pid as its
    // ParentProcessId. (A detached PowerShell has no console and exits.)
    const parent = spawn(
      'cmd.exe',
      [
        '/d',
        '/c',
        'start /b powershell.exe -NoLogo -NoProfile -Command Start-Sleep -Seconds 120',
      ],
      { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true },
    );
    const tdPid = parent.pid as number;
    await new Promise((r) => parent.on('exit', r));
    const runner = new ProcessCommandRunner(createActivityBus());
    const found = await runner.run([
      'powershell.exe',
      '-NoProfile',
      '-Command',
      // cmd also starts a conhost.exe; the sweep must leave that one alone.
      `(Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${tdPid} AND Name = ''powershell.exe''').ProcessId`,
    ]);
    const child = Number(found.stdout.trim().split(/\s+/)[0]);
    expect(Number.isInteger(child) && child > 0, found.stdout).toBe(true);
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive(child)).toBe(true);
    // This test's own pid is recorded too: it is not a PowerShell of tdPid.
    const ended = await sweepOrphans('windows', runner, {
      tdPid,
      ptys: [child, process.pid],
    });
    expect(ended).toEqual([child]);
    await until(() => !alive(child), 10_000, 'the orphan to end');
    expect(alive(process.pid)).toBe(true);
  }, 60_000);
});
