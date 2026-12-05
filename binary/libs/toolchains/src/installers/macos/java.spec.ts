import { defaultsFor, mergeChoices } from '../../options';
import { testPlatforms } from '../../testing/platforms';
import { java } from '../../toolchains/java';
import type { Choices } from '../../types';
import { JVM_DIR, javaMacos } from './java';
import { MAC_HOME, recordMacos, scriptProblems } from './testing/macos-harness';

const run = (overrides: Choices = {}, fail: string[] = []) =>
  recordMacos(javaMacos, mergeChoices(defaultsFor(java, 'macos'), overrides), {
    fail,
  });

describe('java on macOS', () => {
  it('defaults: brew openjdk@21 (user), symlink (root), JAVA_HOME (user), Maven, Gradle', async () => {
    const { runner, ic, done } = run();
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'install OpenJDK 21'],
      ['root', `link OpenJDK 21 into ${JVM_DIR}`],
      ['user', 'set default JDK 21'],
      ['user', 'install Maven'],
      ['user', 'install Gradle'],
    ]);
    const [brew, link, def, maven, gradle] = runner.calls.map((c) => c.script);
    expect(brew).toContain("brew install 'openjdk@21'");
    expect(link).toContain('for p in /opt/homebrew /usr/local; do');
    expect(link).toContain('$p/opt/openjdk@$v/libexec/openjdk.jdk');
    expect(link).toContain('ln -sfn "$src" "$dst"');
    expect(link).not.toMatch(/\bbrew\b/);
    expect(def).toContain("/usr/libexec/java_home -v '21'");
    expect(def).toContain("'# >>> devtools-java >>>'");
    expect(def).toContain('export JAVA_HOME="$JH"');
    expect(maven).toContain("brew install 'maven'");
    expect(gradle).toContain("brew install 'gradle'");
    expect(ic.warnings).toEqual([]);
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('several JDKs in version order; a default outside them falls back to the highest', async () => {
    const { runner, ic, done } = run({
      jdk: ['25', '17'],
      default: '21',
      addons: [],
    });
    await done;
    expect(runner.calls.map((c) => c.label)).toEqual([
      'install OpenJDK 17, 25',
      `link OpenJDK 17, 25 into ${JVM_DIR}`,
      'set default JDK 25',
    ]);
    expect(runner.calls[1]?.script).toContain("for v in '17' '25'; do");
    expect(ic.warnings).toEqual([
      'default JDK 21 is not among the selected JDKs (17, 25); using 25',
    ]);
  });

  it('a failed default or add-on is a warning; a failed link rejects', async () => {
    const soft = run({}, ['set default JDK 21', 'install Maven']);
    await expect(soft.done).resolves.toBeUndefined();
    expect(soft.ic.warnings).toHaveLength(2);

    const hard = run({}, [`link OpenJDK 21 into ${JVM_DIR}`]);
    await expect(hard.done).rejects.toThrow('link OpenJDK 21');
  });

  it('isPresent: a .jdk bundle in /Library/Java/JavaVirtualMachines', () => {
    const probes = (names: string[]) => ({
      ctx: { isRoot: false, user: 'alice', home: MAC_HOME },
      platform: testPlatforms.macos,
      exists: () => false,
      listDir: (p: string) => (p === JVM_DIR ? names : []),
    });
    expect(javaMacos.isPresent?.(probes(['openjdk-21.jdk']))).toBe(true);
    expect(javaMacos.isPresent?.(probes(['temurin-17.jdk', '.DS_Store']))).toBe(
      true,
    );
    expect(javaMacos.isPresent?.(probes([]))).toBe(false);
    expect(javaMacos.isPresent?.(probes(['.DS_Store']))).toBe(false);
  });
});
