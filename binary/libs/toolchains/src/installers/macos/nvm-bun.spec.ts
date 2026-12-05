import { defaultsFor, mergeChoices } from '../../options';
import { testPlatforms } from '../../testing/platforms';
import { nvmBun } from '../../toolchains/nvm-bun';
import type { Choices } from '../../types';
import { nvmBunMacos } from './nvm-bun';
import { MAC_HOME, recordMacos, scriptProblems } from './testing/macos-harness';

const run = (overrides: Choices = {}, fail: string[] = []) =>
  recordMacos(
    nvmBunMacos,
    mergeChoices(defaultsFor(nvmBun, 'macos'), overrides),
    { fail },
  );

describe('nvm-bun on macOS', () => {
  it('installs bun, nvm + LTS, shell init (creating ~/.zshrc), add-ons', async () => {
    const { runner, done } = run();
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'nvm-bun: bun'],
      ['user', 'nvm-bun: nvm + node'],
      ['user', 'nvm-bun: shell init'],
      ['user', 'nvm-bun: pnpm'],
      ['user', 'nvm-bun: typescript'],
    ]);
    const init = runner.calls[2]?.script ?? '';
    expect(init).toContain('[ -f "$f" ] || touch "$f"');
    expect(init).not.toContain('|| continue\n');
    expect(init).toContain("'# >>> nvm >>>'");
    expect(init).toContain("'# >>> bun >>>'");
    expect(runner.calls[1]?.script).toContain("nvm alias default 'lts/*'");
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('without bun: no bun step and no bun rc block', async () => {
    const { runner, done } = run({ bun: false, addons: [] });
    await done;
    expect(runner.calls.map((c) => c.label)).toEqual([
      'nvm-bun: nvm + node',
      'nvm-bun: shell init',
    ]);
    expect(runner.calls[1]?.script).not.toContain('bun');
  });

  it('lts-prev uses BSD-compatible sort', async () => {
    const { runner, done } = run({ node: 'lts-prev', addons: [] });
    await done;
    expect(runner.calls[1]?.script).toContain('sort -un');
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('isPresent looks for ~/.bun/bin/bun', () => {
    const probes = {
      ctx: { isRoot: false, user: 'alice', home: MAC_HOME },
      platform: testPlatforms.macos,
      exists: (p: string) => p === `${MAC_HOME}/.bun/bin/bun`,
      listDir: () => [],
    };
    expect(nvmBunMacos.isPresent?.(probes)).toBe(true);
    expect(nvmBunMacos.isPresent?.({ ...probes, exists: () => false })).toBe(
      false,
    );
  });
});
