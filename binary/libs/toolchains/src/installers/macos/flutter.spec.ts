import { defaultsFor, mergeChoices } from '../../options';
import { flutter } from '../../toolchains/flutter';
import type { Choices } from '../../types';
import { flutterMacos } from './flutter';
import { MAC_HOME, recordMacos, scriptProblems } from './testing/macos-harness';

const run = (
  overrides: Choices = {},
  exists: (p: string) => boolean = () => false,
) =>
  recordMacos(
    flutterMacos,
    mergeChoices(defaultsFor(flutter, 'macos'), overrides),
    { exists },
  );

describe('flutter on macOS', () => {
  it('fresh install: CLT + CocoaPods, clone into ~/development/flutter, all as the user', async () => {
    const { runner, ic, done } = run();
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'install Flutter build prerequisites'],
      ['user', 'clone Flutter (stable)'],
      ['user', 'configure Flutter PATH'],
      ['user', 'precache Flutter'],
      ['user', 'link Flutter to the Android SDK if present'],
      ['user', 'install fvm'],
    ]);
    const [prereq, clone, profile, , link, fvm] = runner.calls.map(
      (c) => c.script,
    );
    expect(prereq).toContain('xcode-select -p');
    expect(prereq).toContain("brew install 'cocoapods'");
    expect(clone).toContain(
      `git clone -b 'stable' https://github.com/flutter/flutter.git "$HOME/development/flutter"`,
    );
    expect(profile).toContain('$HOME/development/flutter/bin');
    expect(link).toContain(
      'flutter config --android-sdk "$HOME/Library/Android/sdk"',
    );
    expect(fvm).toContain('dart pub global activate fvm');
    expect(fvm).toContain('touch "$f"');
    expect(ic.warnings).toEqual([
      expect.stringContaining('Xcode is not installed'),
    ]);
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('existing clone: switches channel and upgrades; Xcode present means no warning', async () => {
    const present = new Set([
      `${MAC_HOME}/development/flutter/.git`,
      '/Applications/Xcode.app',
    ]);
    const { runner, ic, done } = run(
      { channel: 'beta', addons: ['web'] },
      (p) => present.has(p),
    );
    await done;
    expect(runner.calls[1]?.label).toBe('upgrade Flutter (beta)');
    expect(runner.calls[1]?.script).toContain("flutter channel 'beta'");
    expect(runner.calls.at(-1)?.script).toContain(
      'flutter config --enable-web',
    );
    expect(ic.warnings).toEqual([]);
  });
});
