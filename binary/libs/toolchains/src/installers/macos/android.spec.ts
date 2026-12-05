import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultsFor, mergeChoices } from '../../options';
import { android } from '../../toolchains/android';
import type { Choices } from '../../types';
import { LICENSE_ERROR } from '../linux/android';
import {
  CMDLINE_TOOLS_FALLBACK,
  androidMacos,
  latestCmdlineToolsMac,
} from './android';
import { hasBash, recordMacos, scriptProblems } from './testing/macos-harness';

const run = (
  overrides: Choices = {},
  opts: { yes?: boolean; fetch?: typeof fetch } = {},
) =>
  recordMacos(
    androidMacos,
    mergeChoices(defaultsFor(android, 'macos'), overrides),
    opts,
  );

const studio = (html: string) =>
  (async () => new Response(html, { status: 200 })) as unknown as typeof fetch;

describe('android on macOS', () => {
  it('JDK, mac cmdline-tools in ~/Library/Android/sdk, packages, profile: all as the user', async () => {
    const { runner, done } = run(
      {},
      {
        fetch: studio(
          'commandlinetools-mac-13114758_latest.zip commandlinetools-mac-9_latest.zip commandlinetools-linux-99999999_latest.zip',
        ),
      },
    );
    await done;
    expect(runner.calls.map((c) => [c.as, c.label])).toEqual([
      ['user', 'install JDK for the Android SDK'],
      [
        'user',
        'install Android cmdline-tools (commandlinetools-mac-13114758_latest.zip)',
      ],
      ['user', 'install Android SDK packages'],
      ['user', 'write Android SDK profile'],
      ['user', 'link Flutter to the Android SDK if present'],
    ]);
    const [jdk, tools, pkgs, profile] = runner.calls.map((c) => c.script);
    expect(jdk).toContain("brew install 'openjdk@17'");
    expect(tools).toContain(
      "'https://dl.google.com/android/repository/commandlinetools-mac-13114758_latest.zip'",
    );
    expect(tools).toContain('sdk="$HOME/Library/Android/sdk"');
    expect(pkgs).toContain('export JAVA_HOME');
    expect(pkgs).toContain('sort -t- -k2,2n | tail -n 1');
    expect(pkgs).not.toMatch(/mapfile|sort -[a-zA-Z]*V/);
    expect(profile).toContain(
      'export ANDROID_HOME="$HOME/Library/Android/sdk"',
    );
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('refuses without license consent, before any step', async () => {
    const { runner, done } = run({}, { yes: false });
    await expect(done).rejects.toThrow(LICENSE_ERROR);
    expect(runner.calls).toEqual([]);
  });

  it('latest-and-previous takes two platforms; add-ons resolve the newest package', async () => {
    const { runner, done } = run({
      platforms: 'latest-and-previous',
      addons: ['emulator', 'ndk', 'cmake'],
    });
    await done;
    expect(runner.calls[2]?.script).toContain('tail -n 2');
    const labels = runner.calls.map((c) => c.label);
    expect(labels.slice(-3)).toEqual([
      'install Android emulator + system image',
      'install Android NDK',
      'install Android CMake',
    ]);
    expect(runner.calls.at(-3)?.script).toContain('sort -t- -k3,3n');
    expect(scriptProblems(runner.calls)).toEqual([]);
  });

  it('falls back to the pinned mac zip and warns when the page is unusable', async () => {
    const { ic, done } = run({}, { fetch: studio('nothing here') });
    await done;
    expect(ic.warnings).toEqual([
      `could not detect the latest Android cmdline-tools (no commandlinetools link on the page); using ${CMDLINE_TOOLS_FALLBACK}`,
    ]);
    expect(CMDLINE_TOOLS_FALLBACK).toMatch(
      /^commandlinetools-mac-\d+_latest\.zip$/,
    );
  });

  it('latestCmdlineToolsMac reports HTTP errors', async () => {
    const { ic, done } = run({}, { fetch: studio('nothing here') });
    await done;
    const zip = await latestCmdlineToolsMac({
      ...ic,
      fetch: (async () =>
        new Response('', { status: 503 })) as unknown as typeof fetch,
    });
    expect(zip).toBe(CMDLINE_TOOLS_FALLBACK);
    expect(ic.warnings.at(-1)).toContain('HTTP 503');
  });

  describe.skipIf(!hasBash)(
    'sdkmanager scripts against a fake sdkmanager (numeric sort, no arrays)',
    () => {
      const LIST = [
        'Available Packages:',
        '  build-tools;9.0.0             | 9.0.0        | Android SDK Build-Tools 9',
        '  build-tools;35.0.0            | 35.0.0       | Android SDK Build-Tools 35',
        '  build-tools;35.0.10           | 35.0.10      | Android SDK Build-Tools 35',
        '  build-tools;36.0.0-rc1        | 36.0.0 rc1   | Android SDK Build-Tools 36-rc1',
        '  cmake;3.22.1                  | 3.22.1       | CMake 3.22.1',
        '  cmake;3.31.6                  | 3.31.6       | CMake 3.31.6',
        '  ndk;9.1.0                     | 9.1.0        | NDK 9',
        '  ndk;27.0.12077973             | 27.0.12077973 | NDK (Side by side) 27.0.12077973',
        '  platforms;android-9           | 2            | Android SDK Platform 9',
        '  platforms;android-35          | 2            | Android SDK Platform 35',
        '  platforms;android-36          | 2            | Android SDK Platform 36',
        '  platforms;android-36-ext18    | 1            | Android SDK Platform 36-ext18',
        '  system-images;android-9;google_apis;arm64-v8a  | 1 | ARM 64 v8a',
        '  system-images;android-9;google_apis;x86_64     | 1 | Intel x86_64',
        '  system-images;android-36;google_apis;arm64-v8a | 1 | ARM 64 v8a',
        '  system-images;android-36;google_apis;x86_64    | 1 | Intel x86_64',
      ].join('\n');

      let home: string;
      let sdk: string;
      beforeAll(() => {
        home = mkdtempSync(join(tmpdir(), 'android-mac-spec-'));
        sdk = join(home, 'Library/Android/sdk');
        const bin = join(sdk, 'cmdline-tools/latest/bin');
        mkdirSync(bin, { recursive: true });
        writeFileSync(join(sdk, 'list.txt'), `${LIST}\n`);
        writeFileSync(
          join(bin, 'sdkmanager'),
          `#!/bin/bash\ncase "$1" in --list) cat "$ANDROID_HOME/list.txt" ;; --licenses) ;; *) echo "$*" >> "$ANDROID_HOME/installed.txt" ;; esac\n`,
        );
        chmodSync(join(bin, 'sdkmanager'), 0o755);
      });
      afterAll(() => rmSync(home, { recursive: true, force: true }));

      async function installed(
        overrides: Choices,
        label: string,
      ): Promise<string> {
        rmSync(join(sdk, 'installed.txt'), { force: true });
        const { runner, done } = run(overrides);
        await done;
        const script =
          runner.calls.find((c) => c.label === label)?.script ?? '';
        execFileSync('bash', ['-c', `set -e\n${script}`], {
          stdio: 'ignore',
          env: { ...process.env, HOME: home, JAVA_HOME: '/nonexistent' },
        });
        return readFileSync(join(sdk, 'installed.txt'), 'utf8').trim();
      }

      it('installs the newest stable build-tools and the newest platform', async () => {
        await expect(
          installed({}, 'install Android SDK packages'),
        ).resolves.toBe(
          'platform-tools build-tools;35.0.10 platforms;android-36',
        );
      });

      it('installs the two newest platforms for latest-and-previous', async () => {
        await expect(
          installed(
            { platforms: 'latest-and-previous' },
            'install Android SDK packages',
          ),
        ).resolves.toBe(
          'platform-tools build-tools;35.0.10 platforms;android-35 platforms;android-36',
        );
      });

      it('installs the newest NDK, CMake and system image', async () => {
        const all = { addons: ['emulator', 'ndk', 'cmake'] };
        await expect(
          installed(all, 'install Android emulator + system image'),
        ).resolves.toMatch(
          /^emulator system-images;android-36;google_apis;(arm64-v8a|x86_64)$/,
        );
        await expect(installed(all, 'install Android NDK')).resolves.toBe(
          'ndk;27.0.12077973',
        );
        await expect(installed(all, 'install Android CMake')).resolves.toBe(
          'cmake;3.31.6',
        );
      });
    },
  );
});
