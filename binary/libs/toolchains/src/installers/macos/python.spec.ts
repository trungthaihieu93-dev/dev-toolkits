import { defaultsFor, mergeChoices } from '../../options';
import { python } from '../../toolchains/python';
import type { Choices } from '../../types';
import { pythonMacos } from './python';
import { recordMacos, scriptProblems } from './testing/macos-harness';

const run = (overrides: Choices = {}, fail: string[] = []) =>
  recordMacos(
    pythonMacos,
    mergeChoices(defaultsFor(python, 'macos'), overrides),
    { fail },
  );

describe('python on macOS', () => {
  it('defaults: brew python + pipx, profile, uv, ruff via uv', async () => {
    const { runner, ic, done } = run();
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'python: brew packages'],
      ['user', 'python: profile'],
      ['user', 'python: uv'],
      ['user', 'python: ruff'],
    ]);
    const [brew, profile, , ruff] = runner.calls.map((c) => c.script);
    expect(brew).toContain("brew install 'python' 'pipx'");
    expect(brew).toContain('pipx --version');
    expect(profile).toContain('$HOMEBREW_PREFIX/opt/python/libexec/bin');
    expect(ruff).toBe("uv tool install 'ruff'");
    expect(ic.warnings).toEqual([]);
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('without uv, add-ons use pipx; without either they are skipped with a warning', async () => {
    const pipx = run({ uv: false });
    await pipx.done;
    expect(pipx.runner.calls.at(-1)?.script).toBe("pipx install 'ruff'");

    const none = run({ uv: false, pipx: false });
    await none.done;
    expect(none.runner.calls[0]?.script).not.toContain('pipx');
    expect(none.runner.calls.map((c) => c.label)).toEqual([
      'python: brew packages',
      'python: profile',
    ]);
    expect(none.ic.warnings).toEqual([
      'python: add-ons skipped (ruff): they need uv or pipx',
    ]);
  });
});
