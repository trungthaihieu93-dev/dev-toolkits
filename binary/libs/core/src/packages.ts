/**
 * Package installs for every supported package manager. Each builder returns
 * the script plus the side it must run on: Linux package managers as root,
 * Homebrew as the user (it refuses root), winget as the user unless a package
 * needs a machine-wide install.
 */
import type { PackageManager } from './platform';
import { psQuote } from './powershell';
import { aptInstall, fallbackInstall } from './shell';

export interface PackageStep {
  as: 'root' | 'user';
  script: string;
}

/**
 * A winget package id and the scope it installs in (default user). Use
 * `any` for packages whose manifest declares no scope (portable zips): no
 * --scope flag is passed then.
 */
export interface WingetPackage {
  id: string;
  scope?: 'user' | 'machine' | 'any';
}

/** Package names per manager; a manager without an entry is unsupported. */
export type PackageMap = Partial<Record<PackageManager, readonly string[]>>;

const WINGET_ID_RE = /^[A-Za-z0-9][A-Za-z0-9.+_-]*$/;
const CASK_PREFIX = 'cask:';

/**
 * winget exit codes that mean "nothing to do": the package is already
 * installed (APPINSTALLER_CLI_ERROR_PACKAGE_ALREADY_INSTALLED, 0x8A150061)
 * or no newer version applies (APPINSTALLER_CLI_ERROR_UPDATE_NOT_APPLICABLE,
 * 0x8A15002B).
 */
export const WINGET_OK_CODES = [-1978335135, -1978335189] as const;

/**
 * Homebrew install, as the user, with the bulk-then-per-package fallback.
 * Names prefixed `cask:` are installed with `brew install --cask`.
 */
export function brewInstall(pkgs: readonly string[]): string {
  const casks = pkgs
    .filter((p) => p.startsWith(CASK_PREFIX))
    .map((p) => p.slice(CASK_PREFIX.length));
  const formulae = pkgs.filter((p) => !p.startsWith(CASK_PREFIX));
  const parts: string[] = [];
  if (formulae.length) parts.push(fallbackInstall('brew install', formulae));
  if (casks.length) parts.push(fallbackInstall('brew install --cask', casks));
  if (!parts.length) throw new Error('brewInstall needs at least one package');
  return parts.join('\n');
}

/**
 * winget installs (PowerShell), one package at a time, non-interactive and
 * with the source and package agreements accepted. Every package is tried;
 * if any failed, the step fails afterwards and names them, so the toolchain
 * is not reported as installed. "Already installed" counts as success. PATH
 * is reloaded afterwards.
 */
export function wingetInstall(pkgs: readonly WingetPackage[]): string {
  if (pkgs.length === 0)
    throw new Error('wingetInstall needs at least one package');
  const lines: string[] = ['$wingetFailed = @()'];
  for (const { id, scope = 'user' } of pkgs) {
    if (!WINGET_ID_RE.test(id))
      throw new Error(`invalid winget id: ${JSON.stringify(id)}`);
    lines.push(
      `& winget install --id ${psQuote(id)} --exact${scope === 'any' ? '' : ` --scope ${scope}`} --silent --accept-source-agreements --accept-package-agreements --disable-interactivity`,
      `if ($LASTEXITCODE -ne 0 -and @(${WINGET_OK_CODES.join(', ')}) -notcontains $LASTEXITCODE) { $wingetFailed += ${psQuote(id)} }`,
    );
  }
  lines.push(
    'Update-SessionPath',
    `if ($wingetFailed.Count -gt 0) { throw "winget could not install: $($wingetFailed -join ', ')" }`,
  );
  return lines.join('\n');
}

/** Install `pkgs` with `pm` (names as that manager spells them). */
export function pkgInstall(
  pm: PackageManager,
  pkgs: readonly string[],
): PackageStep {
  switch (pm) {
    case 'apt':
      return { as: 'root', script: aptInstall(pkgs) };
    case 'dnf':
      return {
        as: 'root',
        script: fallbackInstall('dnf install -y', pkgs, 'dnf install'),
      };
    case 'pacman':
      return {
        as: 'root',
        script: fallbackInstall(
          'pacman -S --needed --noconfirm',
          pkgs,
          'pacman install',
        ),
      };
    case 'brew':
      return { as: 'user', script: brewInstall(pkgs) };
    case 'winget':
      return {
        as: 'user',
        script: wingetInstall(pkgs.map((id) => ({ id }))),
      };
  }
}

/** The names `map` lists for `pm`; throws when that manager is not covered. */
export function pkgFor(
  pm: PackageManager | undefined,
  map: PackageMap,
  who: string,
): readonly string[] {
  const names = pm ? map[pm] : undefined;
  if (!names)
    throw new Error(
      `${who} has no ${pm ?? 'supported'} packages${pm ? '' : ' (no apt, dnf or pacman found)'}`,
    );
  return names;
}
