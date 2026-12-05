/**
 * Test helpers for the macOS installers: run one with a RecordingRunner on
 * the macOS test platform, and check the recorded scripts for what breaks
 * on macOS (bash 3.2, BSD tools, Homebrew as root). Pure: no test-runner
 * imports, so specs make the assertions.
 */
import { spawnSync } from 'node:child_process';
import {
  RecordingRunner,
  rootScript,
  userScript,
  type Logger,
  type Platform,
  type RecordedCall,
} from '@dev-toolchain/core';
import { createInstallContext } from '../../../install-context';
import { testPlatforms } from '../../../testing/platforms';
import type { Choices, InstallContext, Installer } from '../../../types';

/** bash for `bash -n`; skipped on Windows (Git Bash) like the Linux specs. */
export const hasBash =
  process.platform !== 'win32' && spawnSync('bash', ['--version']).status === 0;

export const MAC_HOME = '/Users/alice';

const silent: Logger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

/** Offline fetch: every version lookup falls back to its pinned value. */
export const offlineFetch = (async () => {
  throw new Error('offline');
}) as unknown as typeof fetch;

export interface RecordOptions {
  /** Labels whose step fails with exit code 1. */
  fail?: string[];
  yes?: boolean;
  platform?: Platform;
  fetch?: typeof fetch;
  exists?: (path: string) => boolean;
  listDir?: (path: string) => string[];
}

/** Start `installer.install` on macOS with a RecordingRunner; await `done`. */
export function recordMacos(
  installer: Installer,
  choices: Choices,
  opts: RecordOptions = {},
): { runner: RecordingRunner; ic: InstallContext; done: Promise<void> } {
  const runner = new RecordingRunner(new Set(opts.fail ?? []));
  const ic = createInstallContext({
    runner,
    ctx: { isRoot: false, user: 'alice', home: MAC_HOME },
    platform: opts.platform ?? testPlatforms.macos,
    logger: silent,
    yes: opts.yes ?? true,
    fetch: opts.fetch ?? offlineFetch,
    exists: opts.exists ?? (() => false),
    listDir: opts.listDir ?? (() => []),
  });
  return { runner, ic, done: installer.install(ic, choices) };
}

/** Constructs that fail on macOS's /bin/bash 3.2 or BSD userland, plus Linux-only tools. */
const NOT_ON_MACOS: readonly { re: RegExp; why: string }[] = [
  { re: /\bmapfile\b/, why: 'mapfile (bash 4)' },
  { re: /\breadarray\b/, why: 'readarray (bash 4)' },
  { re: /\bdeclare\s+-[A-Za-z]*A/, why: 'declare -A (bash 4)' },
  { re: /\$\{[^}]*(,,|\^\^)/, why: '${x,,} / ${x^^} (bash 4)' },
  { re: /\bsha256sum\b/, why: 'sha256sum (use shasum -a 256)' },
  { re: /\bsort\b[^|;\n]*\s-[A-Za-z]*V/, why: 'sort -V' },
  {
    re: /\bsed\b(?:[^|;\n]*\s)?-i(?:\s+(?!'')|$)/m,
    why: "sed -i without a suffix (BSD needs -i '')",
  },
  {
    re: /\b(apt-get|dpkg|runuser|systemctl|update-alternatives)\b/,
    why: 'Linux-only tool',
  },
  { re: /\/usr\/lib\/jvm\b/, why: 'Linux JDK path' },
];

/** Reasons `script` would not work on macOS; [] when none were found. */
export function macosScriptViolations(script: string): string[] {
  return NOT_ON_MACOS.filter(({ re }) => re.test(script)).map(({ why }) => why);
}

/**
 * Every problem in the recorded calls: macOS-incompatible constructs,
 * Homebrew run as root, and (when bash is available) `bash -n` failures of
 * the script as the runner wraps it.
 */
export function scriptProblems(calls: readonly RecordedCall[]): string[] {
  const problems: string[] = [];
  for (const call of calls) {
    const where = `${call.as} ${call.label}`;
    for (const why of macosScriptViolations(call.script))
      problems.push(`${where}: ${why}`);
    if (call.as === 'root' && /\bbrew\b/.test(call.script))
      problems.push(`${where}: Homebrew must not run as root`);
    if (hasBash) {
      const wrapped =
        call.as === 'root'
          ? rootScript(call.script)
          : userScript(call.script, 'macos');
      const res = spawnSync('bash', ['-n'], {
        input: wrapped,
        encoding: 'utf8',
      });
      if (res.status !== 0) problems.push(`${where}: bash -n: ${res.stderr}`);
    }
  }
  return problems;
}
