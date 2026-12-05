import { knownArch, psQuote, wingetInstall } from '@dev-toolchain/core';
import { choiceBool, choiceList } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { runRemoteScript } from './ps';

/** python.org CPython, newest 3.x minor on winget (per-user install). */
export const PYTHON_WINGET_ID = 'Python.Python.3.14';

/**
 * The per-user CPython by path: `python` on PATH may be the Microsoft Store
 * alias in WindowsApps, which opens the Store instead of running Python.
 */
function pyPath(arch: 'amd64' | 'arm64'): string {
  const folder = arch === 'arm64' ? 'Python314-arm64' : 'Python314';
  return `$py = Join-Path $env:LOCALAPPDATA 'Programs\\Python\\${folder}\\python.exe'`;
}

/** Windows installer of `python`; metadata and options in toolchains/python.ts. */
export const pythonWindows: Installer = {
  async install(ic, choices) {
    const PY = pyPath(knownArch(ic.platform));
    const withUv = choiceBool(choices, 'uv');
    const withPipx = choiceBool(choices, 'pipx');
    const addons = choiceList(choices, 'addons');

    ic.logger.log('Installing Python 3 (python.org, per user)');
    await ic.runner.asUser(
      [
        wingetInstall([{ id: PYTHON_WINGET_ID }]),
        PY,
        "if (-not (Test-Path -LiteralPath $py)) { throw 'python.exe not found after the winget install' }",
        'Invoke-Native $py --version',
        'Invoke-Native $py -m pip --version',
      ].join('\n'),
      'python: winget',
    );

    if (withUv) {
      ic.logger.log('Installing uv (latest)');
      await ic.runner.asUser(
        [
          runRemoteScript('https://astral.sh/uv/install.ps1'),
          'Update-SessionPath',
          'Invoke-Native uv --version',
        ].join('\n'),
        'python: uv',
      );
    }
    if (withPipx) {
      await ic.runner.asUser(
        [
          PY,
          'Invoke-Native $py -m pip install --user --upgrade pipx',
          'Invoke-Native $py -m pipx ensurepath',
          'Update-SessionPath',
        ].join('\n'),
        'python: pipx',
      );
    }

    if (addons.length === 0) return;
    const installer = withUv
      ? 'Invoke-Native uv tool install'
      : withPipx
        ? `${PY}\nInvoke-Native $py -m pipx install`
        : undefined;
    if (!installer) {
      ic.warn(
        `python: add-ons skipped (${addons.join(', ')}): they need uv or pipx`,
      );
      return;
    }
    for (const name of addons) {
      await tryAddon(ic, `python: add-on ${name}`, () =>
        ic.runner.asUser(`${installer} ${psQuote(name)}`, `python: ${name}`),
      );
    }
  },
};
