import { RecordingCommandRunner } from '../exec/command-runner';
import { parsePsTable, PS_ARGV, psTable, terminalPids } from './process-tree';

/** `ps -axo pid=,ppid=,pgid=,tty=` on macOS with td running a terminal. */
const PS = [
  '    1     0     1 ??',
  '  700     1   700 ttys000', // the user's own Terminal.app shell
  '  900   700   900 ttys000', // td, started from it
  '  950   900   950 ??', // script (td starts it detached)
  '  951   950   951 ttys004', // the shell on the new tty
  '  960   951   960 ttys004', // a background job (own group, same tty)
  '  961   951   951 ttys004', // a foreground child
  'garbage',
  '',
].join('\n');

describe('macOS process tree from ps', () => {
  const rows = parsePsTable(PS);

  it('parses pid, ppid, pgid and the tty device', () => {
    expect(rows).toHaveLength(7);
    expect(rows[4]).toEqual({
      pid: 951,
      ppid: 950,
      pgid: 951,
      tty: '/dev/ttys004',
    });
    expect(rows[0].tty).toBeNull();
  });

  it("finds script, the shell and everything on its tty, never td or the user's terminal", () => {
    expect(
      terminalPids(rows, 950, '/dev/ttys004', { pid: 900, pgid: 900 }).sort(),
    ).toEqual([950, 951, 960, 961]);
    // Before the tty is known: script's own group only.
    expect(terminalPids(rows, 950, null, { pid: 900, pgid: 900 })).toEqual([
      950,
    ]);
    // td itself is never a target, even on a tty it shares.
    expect(
      terminalPids(rows, 950, '/dev/ttys000', { pid: 900, pgid: 900 }),
    ).not.toContain(900);
    expect(terminalPids(rows, 1, '/dev/ttys004')).toEqual([]);
  });

  it('runs ps through the CommandRunner and reads nothing on failure', async () => {
    const ok = new RecordingCommandRunner(() => ({ stdout: PS }));
    expect(await psTable(ok)).toHaveLength(7);
    expect(ok.calls[0].argv).toEqual([...PS_ARGV]);
    const failed = new RecordingCommandRunner(() => ({ code: 1 }));
    expect(await psTable(failed)).toEqual([]);
  });
});
