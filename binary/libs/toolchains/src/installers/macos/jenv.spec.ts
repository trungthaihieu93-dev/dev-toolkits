import { defaultsFor, mergeChoices } from '../../options';
import { jenv } from '../../toolchains/jenv';
import type { Choices } from '../../types';
import { jenvMacos } from './jenv';
import { recordMacos, scriptProblems } from './testing/macos-harness';

const run = (overrides: Choices = {}, fail: string[] = []) =>
  recordMacos(jenvMacos, mergeChoices(defaultsFor(jenv, 'macos'), overrides), {
    fail,
  });

describe('jenv on macOS', () => {
  it('brew jenv, registers the JavaVirtualMachines JDKs, plugins, global, rc init', async () => {
    const { runner, ic, done } = run();
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'install jenv and register JDKs'],
      ['user', 'enable jenv plugin export'],
      ['user', 'set jenv global 21'],
      ['user', 'add jenv to shell rc files'],
    ]);
    const install = runner.calls[0]?.script ?? '';
    expect(install).toContain("brew install 'jenv'");
    expect(install).toContain(
      "for d in '/Library/Java/JavaVirtualMachines'/*.jdk; do",
    );
    expect(install).toContain('jenv add "$d/Contents/Home"');
    // Symlinked Homebrew JDKs must be registered too.
    expect(install).not.toContain('! -L');
    expect(runner.calls[3]?.script).toContain('touch "$f"');
    expect(ic.warnings).toEqual([]);
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('an unregistered global version is a warning', async () => {
    const { ic, done } = run({ global: '25' }, ['set jenv global 25']);
    await done;
    expect(ic.warnings).toEqual([
      expect.stringContaining('setting the jenv global version to 25'),
    ]);
  });
});
