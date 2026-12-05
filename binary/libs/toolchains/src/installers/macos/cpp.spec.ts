import { defaultsFor, mergeChoices } from '../../options';
import { testPlatforms } from '../../testing/platforms';
import { cpp } from '../../toolchains/cpp';
import type { Choices } from '../../types';
import { cppMacos, cppPackagesMacos } from './cpp';
import { recordMacos, scriptProblems } from './testing/macos-harness';

const run = (overrides: Choices = {}, fail: string[] = []) =>
  recordMacos(cppMacos, mergeChoices(defaultsFor(cpp, 'macos'), overrides), {
    fail,
  });

describe('cppPackagesMacos', () => {
  it('maps compilers and build systems to formulae, de-duplicated', () => {
    expect(cppPackagesMacos(['gcc', 'clang'], ['cmake-ninja', 'make'])).toEqual(
      [
        'gcc',
        'llvm',
        'lld',
        'cmake',
        'ninja',
        'make',
        'pkgconf',
        'autoconf',
        'automake',
        'libtool',
        'bison',
        'flex',
        'ccache',
      ],
    );
  });

  it('adds gdb only on Intel Macs', () => {
    expect(cppPackagesMacos(['gcc'], [], 'amd64')).toContain('gdb');
    expect(cppPackagesMacos(['gcc'], [], 'arm64')).not.toContain('gdb');
  });

  it('rejects unknown values', () => {
    expect(() => cppPackagesMacos(['msvc'], [])).toThrow(
      'cpp: unknown compiler: msvc',
    );
    expect(() => cppPackagesMacos([], ['bazel'])).toThrow(
      'cpp: unknown build system: bazel',
    );
  });
});

describe('cpp on macOS', () => {
  it('defaults: CLT check + brew packages, llvm on PATH after Apple clang, cppcheck', async () => {
    const { runner, ic, done } = run();
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'cpp: packages'],
      ['user', 'cpp: llvm profile'],
      ['user', 'cpp: cppcheck'],
    ]);
    const [pkgs, profile, cppcheck] = runner.calls.map((c) => c.script);
    expect(pkgs?.indexOf('xcode-select -p')).toBeLessThan(
      pkgs?.indexOf('brew install') ?? -1,
    );
    expect(pkgs).toContain("'llvm' 'lld' 'cmake' 'ninja' 'meson' 'make'");
    expect(pkgs).not.toContain('valgrind');
    expect(pkgs).toContain('"$HOMEBREW_PREFIX/opt/llvm/bin/clang" --version');
    expect(profile).toContain(
      'export PATH="$PATH:$HOMEBREW_PREFIX/opt/llvm/bin"',
    );
    expect(cppcheck).toContain("brew install 'cppcheck'");
    expect(ic.warnings).toEqual([]);
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('gcc only: no llvm profile; conan and vcpkg as the user', async () => {
    const { runner, done } = recordMacos(
      cppMacos,
      mergeChoices(defaultsFor(cpp, 'macos'), {
        compilers: ['gcc'],
        addons: ['conan', 'vcpkg'],
      }),
      { platform: { ...testPlatforms.macos, arch: 'amd64' } },
    );
    await done;
    expect(runner.calls.map((c) => c.label)).toEqual([
      'cpp: packages',
      'cpp: conan',
      'cpp: vcpkg',
    ]);
    expect(runner.calls[0]?.script).toContain("'gcc' 'gdb'");
    expect(runner.calls[2]?.script).toContain('bootstrap-vcpkg.sh');
    expect(runner.calls[2]?.script).toContain('touch "$f"');
    expect(runner.calls.every((c) => c.as === 'user')).toBe(true);
  });

  it('add-on failures become warnings', async () => {
    const { ic, done } = run({}, ['cpp: cppcheck']);
    await done;
    expect(ic.warnings).toEqual([
      expect.stringMatching(/^cpp add-on cppcheck failed/),
    ]);
  });
});
