import { defaultsFor, mergeChoices } from '../../options';
import { rust } from '../../toolchains/rust';
import type { Choices } from '../../types';
import { rustMacos } from './rust';
import { recordMacos, scriptProblems } from './testing/macos-harness';

const run = (overrides: Choices = {}, fail: string[] = []) =>
  recordMacos(rustMacos, mergeChoices(defaultsFor(rust, 'macos'), overrides), {
    fail,
  });

describe('rust on macOS', () => {
  it('checks the Command Line Tools, then rustup as the user; no root step', async () => {
    const { runner, ic, done } = run();
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'rust: rustup'],
      ['user', 'rust: cargo-nextest'],
    ]);
    const script = runner.calls[0]?.script ?? '';
    expect(script.indexOf('xcode-select -p')).toBeLessThan(
      script.indexOf('sh.rustup.rs'),
    );
    expect(script).toContain(
      "rustup component add 'clippy' 'rustfmt' 'rust-analyzer'",
    );
    expect(ic.warnings).toEqual([]);
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('add-on failures become warnings', async () => {
    const { ic, done } = run({ addons: ['cargo-watch'] }, [
      'rust: cargo-watch',
    ]);
    await done;
    expect(ic.warnings).toEqual([
      expect.stringMatching(/^rust: add-on cargo-watch failed/),
    ]);
  });

  it('a failed rustup step rejects', async () => {
    const { done } = run({}, ['rust: rustup']);
    await expect(done).rejects.toThrow('rust: rustup');
  });
});
