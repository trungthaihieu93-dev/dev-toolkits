import { defaultsFor, mergeChoices } from '../../options';
import { docker } from '../../toolchains/docker';
import type { Choices } from '../../types';
import { DOCKER_DESKTOP_CASK, dockerMacos } from './docker';
import { recordMacos, scriptProblems } from './testing/macos-harness';

const run = (overrides: Choices = {}, fail: string[] = []) =>
  recordMacos(
    dockerMacos,
    mergeChoices(defaultsFor(docker, 'macos'), overrides),
    { fail },
  );

describe('docker on macOS', () => {
  it('has no group option on macOS', () => {
    expect(defaultsFor(docker, 'macos')).not.toHaveProperty('group');
  });

  it('Docker Desktop cask as the user, then a reminder to start it once', async () => {
    const { runner, ic, done } = run();
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'docker: Docker Desktop'],
      ['user', 'docker: lazydocker'],
    ]);
    expect(runner.calls[0]?.script).toContain(
      `brew install --cask '${DOCKER_DESKTOP_CASK}'`,
    );
    expect(runner.calls[0]?.script).toContain(
      "brew list --cask 'docker-desktop' >/dev/null",
    );
    expect(runner.calls[1]?.script).toContain("brew install 'lazydocker'");
    expect(ic.warnings).toEqual([
      expect.stringContaining('start Docker Desktop once'),
    ]);
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('all add-ons from brew; a failing one is a warning', async () => {
    const { runner, ic, done } = run(
      { addons: ['lazydocker', 'dive', 'hadolint'] },
      ['docker: dive'],
    );
    await done;
    expect(runner.calls.map((c) => c.label)).toEqual([
      'docker: Docker Desktop',
      'docker: lazydocker',
      'docker: dive',
      'docker: hadolint',
    ]);
    expect(runner.calls[3]?.script).toContain('hadolint --version');
    expect(ic.warnings.at(-1)).toMatch(/^docker add-on dive failed/);
  });

  it('a failed Docker Desktop install rejects', async () => {
    const { done } = run({}, ['docker: Docker Desktop']);
    await expect(done).rejects.toThrow('docker: Docker Desktop');
  });
});
