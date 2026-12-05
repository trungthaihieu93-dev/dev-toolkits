import { defaultsFor, mergeChoices } from '../../options';
import { pyenv } from '../../toolchains/pyenv';
import type { Choices } from '../../types';
import { BUILD_DEPS, pyenvMacos } from './pyenv';
import { recordMacos, scriptProblems } from './testing/macos-harness';

const run = (overrides: Choices = {}, fail: string[] = []) =>
  recordMacos(
    pyenvMacos,
    mergeChoices(defaultsFor(pyenv, 'macos'), overrides),
    { fail },
  );

describe('pyenv on macOS', () => {
  it('brew pyenv + build deps, rc init (creating ~/.zshrc), newest Python', async () => {
    const { runner, done } = run();
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'pyenv: install'],
      ['user', 'pyenv: shell init'],
      ['user', 'pyenv: python'],
    ]);
    const [install, init, py] = runner.calls.map((c) => c.script);
    expect(install).toContain('xcode-select -p');
    expect(install).toContain(
      `brew install 'pyenv' ${BUILD_DEPS.map((p) => `'${p}'`).join(' ')}`,
    );
    expect(init).toContain('touch "$f"');
    expect(init).toContain('eval "$(pyenv init -)"');
    expect(py).toContain('tail -n 1 | head -n 1');
    expect(py).toContain('pyenv global "$ver"');
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('python=none skips the Python step; the virtualenv add-on comes from brew', async () => {
    const { runner, done } = run({
      python: 'none',
      addons: ['pyenv-virtualenv'],
    });
    await done;
    expect(runner.calls.map((c) => c.label)).toEqual([
      'pyenv: install',
      'pyenv: shell init',
      'pyenv: pyenv-virtualenv',
    ]);
    expect(runner.calls[2]?.script).toContain(
      "brew install 'pyenv-virtualenv'",
    );
    expect(runner.calls[2]?.script).toContain('pyenv virtualenv-init -');
  });

  it('latest-2 goes three minors deep', async () => {
    const { runner, done } = run({ python: 'latest-2' });
    await done;
    expect(runner.calls[2]?.script).toContain('tail -n 3 | head -n 1');
  });
});
