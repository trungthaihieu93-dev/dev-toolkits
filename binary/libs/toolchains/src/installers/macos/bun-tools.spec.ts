import { defaultsFor } from '../../options';
import { bunTools } from '../../toolchains/bun-tools';
import { bunToolsMacos } from './bun-tools';
import { recordMacos, scriptProblems } from './testing/macos-harness';

describe('bun-tools on macOS', () => {
  it('bun add -g for each selected package, as the user', async () => {
    const { runner, done } = recordMacos(
      bunToolsMacos,
      defaultsFor(bunTools, 'macos'),
    );
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'bun-tools: bun add -g'],
    ]);
    expect(runner.calls[0]?.script).toContain("for p in 'nx' 'turbo'");
    expect(runner.calls[0]?.script).toContain("'@openai/codex'");
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('does nothing without packages', async () => {
    const { runner, done } = recordMacos(bunToolsMacos, { packages: [] });
    await done;
    expect(runner.calls).toEqual([]);
  });
});
