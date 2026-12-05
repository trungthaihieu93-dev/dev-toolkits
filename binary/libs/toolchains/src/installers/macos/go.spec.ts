import { defaultsFor, mergeChoices } from '../../options';
import { testPlatforms } from '../../testing/platforms';
import { go } from '../../toolchains/go';
import type { Choices } from '../../types';
import { goMacos } from './go';
import { recordMacos, scriptProblems } from './testing/macos-harness';

const run = (overrides: Choices = {}, fail: string[] = []) =>
  recordMacos(goMacos, mergeChoices(defaultsFor(go, 'macos'), overrides), {
    fail,
  });

describe('go on macOS', () => {
  it('defaults: brew go, ~/go/bin in the login profiles, gopls, golangci-lint from brew', async () => {
    const { runner, ic, done } = run();
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'go: brew install'],
      ['user', 'go: profile'],
      ['user', 'go: gopls'],
      ['user', 'go: golangci-lint'],
    ]);
    const [brew, profile, gopls, lint] = runner.calls.map((c) => c.script);
    expect(brew).toContain("if ! brew install 'go'; then");
    expect(brew).toMatch(/\ngo version$/);
    expect(profile).toContain('"$HOME/.zprofile"');
    expect(profile).toContain('export PATH="$PATH:$HOME/go/bin"');
    expect(gopls).toContain('go install golang.org/x/tools/gopls@latest');
    expect(lint).toContain("brew install 'golangci-lint'");
    expect(lint).toContain('golangci-lint --version');
    expect(ic.warnings).toEqual([]);
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('delve via go install; add-on failures become warnings', async () => {
    const { runner, ic, done } = run(
      { addons: ['gopls', 'golangci-lint', 'delve'] },
      ['go: gopls'],
    );
    await expect(done).resolves.toBeUndefined();
    expect(runner.calls.at(-1)?.script).toContain(
      'go install github.com/go-delve/delve/cmd/dlv@latest',
    );
    expect(ic.warnings).toEqual([
      expect.stringMatching(/^go: add-on gopls failed: /),
    ]);
  });

  it('refuses a platform without Homebrew before running anything', async () => {
    const { runner, done } = recordMacos(goMacos, defaultsFor(go, 'macos'), {
      platform: { ...testPlatforms.macos, pm: undefined },
    });
    await expect(done).rejects.toThrow('go needs brew');
    expect(runner.calls).toEqual([]);
  });
});
