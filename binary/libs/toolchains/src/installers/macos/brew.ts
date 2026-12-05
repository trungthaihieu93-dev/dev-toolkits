/**
 * Homebrew and Xcode Command Line Tools on macOS. Every step here runs as
 * the user (`ic.runner.asUser`): Homebrew refuses to run as root, and its
 * installer asks for the user's sudo password itself.
 */
import {
  BREW_SHELLENV,
  shQuote,
  writeUserProfileBlock,
} from '@dev-toolchain/core';
import type { InstallContext } from '../../types';
import { requirePackageManager } from '../shared';

/** Official Homebrew install script. */
export const HOMEBREW_INSTALL_URL =
  'https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh';

export const CLT_MISSING =
  'Xcode Command Line Tools are missing; the installer window was opened: finish the Command Line Tools install, then rerun';

/**
 * User script: fail unless the Xcode Command Line Tools (compilers, git,
 * make) are installed. When they are missing it opens Apple's installer and
 * fails, because that install finishes outside this run.
 */
export const XCODE_CLT_CHECK = [
  'if ! xcode-select -p >/dev/null 2>&1; then',
  '  xcode-select --install >/dev/null 2>&1 || true',
  `  echo ${shQuote(CLT_MISSING)} >&2`,
  '  exit 1',
  'fi',
].join('\n');

/** Login-profile line loading brew shellenv; the same prefix lookup as the runner prelude. */
export const BREW_PROFILE = BREW_SHELLENV.replace(/;$/, '');

export interface EnsureBrewOptions {
  /** `-y/--yes`: run the Homebrew installer with NONINTERACTIVE=1. */
  yes: boolean;
}

/**
 * User script: install Homebrew when `brew` is missing, put it on PATH for
 * the rest of the script and add its shellenv to the login profiles. The
 * installer needs a terminal for its prompts unless NONINTERACTIVE=1 (only
 * with -y); without a terminal and without -y it fails with the manual
 * command. The prefix (/opt/homebrew or /usr/local) is never assumed before
 * brew exists.
 */
export function ensureBrewScript({ yes }: EnsureBrewOptions): string {
  const manual = `/bin/bash -c "$(curl -fsSL ${HOMEBREW_INSTALL_URL})"`;
  const interactive = yes
    ? ['  export NONINTERACTIVE=1']
    : [
        '  if [ ! -t 0 ]; then',
        `    echo ${shQuote(`Homebrew is missing and there is no terminal for its installer; install it with: ${manual}`)} >&2`,
        '    exit 1',
        '  fi',
      ];
  return [
    'if ! command -v brew >/dev/null 2>&1; then',
    ...interactive,
    `  /bin/bash -c "$(curl -fsSL ${shQuote(HOMEBREW_INSTALL_URL)})"`,
    `  ${BREW_PROFILE}`,
    'fi',
    `command -v brew >/dev/null 2>&1 || { echo ${shQuote('brew is not on PATH after the Homebrew install')} >&2; exit 1; }`,
    'brew --version | head -n 1',
    writeUserProfileBlock('brew', BREW_PROFILE),
  ].join('\n');
}

/** One user step of preparing macOS, with its label. */
export interface MacosPrepareStep {
  label: string;
  /** Run with `ic.runner.asUser`. */
  script: string;
}

/** Steps before any macOS toolchain: the Command Line Tools, then Homebrew. */
export function prepareMacos(opts: EnsureBrewOptions): MacosPrepareStep[] {
  return [
    { label: 'check Xcode Command Line Tools', script: XCODE_CLT_CHECK },
    { label: 'install or find Homebrew', script: ensureBrewScript(opts) },
  ];
}

/** Throw before anything runs unless the platform's package manager is Homebrew. */
export function requireBrew(ic: InstallContext, who: string): void {
  requirePackageManager(ic, who, ['brew']);
}
