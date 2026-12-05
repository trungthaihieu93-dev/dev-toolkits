import { spawnSync } from 'node:child_process';
import { RecordingRunner, type Logger } from '@dev-toolchain/core';
import { catalogFor } from '../../catalog';
import { createInstallContext } from '../../install-context';
import { defaultsFor, optionsFor } from '../../options';
import { testPlatforms } from '../../testing/platforms';
import type { Choices } from '../../types';
import { cppPackages } from './cpp';
import { dockerRpmRepo } from './docker';
import { BASE_PACKAGES, prepareLinux } from './packages';

const hasBash =
  process.platform !== 'win32' && spawnSync('bash', ['--version']).status === 0;
const logger: Logger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

/** Every option at its default, every add-on selected. */
function allAddons(id: string, os: 'linux'): Choices {
  const t = catalogFor(os).find((x) => x.id === id);
  if (!t) throw new Error(id);
  const choices = defaultsFor(t, os);
  const addons = optionsFor(t, os).find((o) => o.key === 'addons');
  if (addons?.kind === 'multi')
    choices['addons'] = addons.choices.map((c) => c.value);
  return choices;
}

async function record(pm: 'dnf' | 'pacman', id: string) {
  const t = catalogFor('linux').find((x) => x.id === id);
  if (!t) throw new Error(id);
  const runner = new RecordingRunner();
  const ic = createInstallContext({
    runner,
    ctx: { isRoot: true, user: 'alice', home: '/home/alice' },
    platform: testPlatforms[pm],
    logger,
    yes: true,
    // Offline: every version lookup uses its pinned fallback, so output is stable.
    fetch: (async () => {
      throw new Error('offline');
    }) as typeof fetch,
    exists: (p) => p === '/run/systemd/system',
    listDir: () => [],
  });
  await t.install(ic, allAddons(id, 'linux'));
  return { calls: runner.calls, warnings: ic.warnings };
}

const IDS = catalogFor('linux').map((t) => t.id);

describe.each(['dnf', 'pacman'] as const)('Linux installers on %s', (pm) => {
  it.each(IDS)('%s', async (id) => {
    const { calls, warnings } = await record(pm, id);
    expect(calls.length, id).toBeGreaterThan(0);
    // No apt-isms leak into other distros.
    for (const c of calls) {
      expect(c.script, `${id}: ${c.label}`).not.toMatch(/\bapt-get\b|\bdpkg\b/);
      if (hasBash)
        expect(
          spawnSync('bash', ['-n', '-c', c.script]).status,
          `${id}: ${c.label}`,
        ).toBe(0);
    }
    expect({ calls, warnings }).toMatchSnapshot();
  });
});

describe('cppPackages per package manager', () => {
  it('maps compilers, build systems and common tools', () => {
    expect(cppPackages(['gcc', 'clang'], ['cmake-ninja'], 'dnf')).toEqual([
      'gcc',
      'gcc-c++',
      'gdb',
      'make',
      'clang',
      'clang-tools-extra',
      'lld',
      'lldb',
      'cmake',
      'ninja-build',
      'pkgconf-pkg-config',
      'autoconf',
      'automake',
      'libtool',
      'bison',
      'flex',
      'ccache',
      'valgrind',
      'binutils',
    ]);
    expect(cppPackages(['clang'], ['meson'], 'pacman')).toContain('meson');
    expect(cppPackages(['clang'], ['cmake-ninja'], 'pacman')).toContain(
      'ninja',
    );
  });
});

describe('dockerRpmRepo', () => {
  it.each([
    [{ id: 'fedora', idLike: [] }, 'fedora'],
    [{ id: 'rhel', idLike: ['fedora'] }, 'rhel'],
    [{ id: 'rocky', idLike: ['rhel', 'centos', 'fedora'] }, 'rhel'],
    [{ id: 'almalinux', idLike: ['rhel', 'centos', 'fedora'] }, 'rhel'],
    [{ id: 'nobara', idLike: ['fedora'] }, 'fedora'],
  ])('%j -> %s', (distro, repo) => {
    expect(dockerRpmRepo(distro)).toBe(repo);
  });

  it('rejects other distros', () => {
    expect(() => dockerRpmRepo({ id: 'opensuse', idLike: ['suse'] })).toThrow(
      "unsupported distro for Docker's RPM repo: opensuse",
    );
  });
});

describe('prepareLinux', () => {
  it('apt matches install-toolchains.sh: update, then the base packages', () => {
    expect(prepareLinux('apt').map((s) => s.label)).toEqual([
      'apt-get update',
      'install base packages',
    ]);
    expect(prepareLinux('apt')[0]?.script).toBe('apt-get update -y');
    expect(BASE_PACKAGES.apt).toEqual([
      'curl',
      'ca-certificates',
      'git',
      'unzip',
      'xz-utils',
      'zip',
    ]);
  });

  it('dnf only installs; pacman upgrades the whole system first', () => {
    expect(prepareLinux('dnf').map((s) => s.label)).toEqual([
      'install base packages',
    ]);
    expect(prepareLinux('pacman')[0]).toEqual({
      label: 'pacman -Syu (full system upgrade)',
      script: 'pacman -Syu --noconfirm',
    });
    expect(prepareLinux('pacman')[1]?.script).toContain(
      "pacman -S --needed --noconfirm 'curl'",
    );
  });
});
