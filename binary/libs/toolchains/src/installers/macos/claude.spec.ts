import { claudeMacos } from './claude';
import { recordMacos, scriptProblems } from './testing/macos-harness';

describe('claude on macOS', () => {
  it('runs the native installer as the user', async () => {
    const { runner, done } = recordMacos(claudeMacos, {});
    await done;
    expect(runner.calls).toEqual([
      {
        as: 'user',
        label: 'claude: native installer',
        script:
          'curl -fsSL https://claude.ai/install.sh | bash; claude --version',
      },
    ]);
    expect(scriptProblems(runner.calls)).toEqual([]);
  });
});
