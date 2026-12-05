import { choiceString } from '../../options';
import type { Installer } from '../../types';

const INSTALLER_URL =
  'https://raw.githubusercontent.com/pyenv-win/pyenv-win/master/pyenv-win/install-pyenv-win.ps1';

/** pyenv-win's own installer sets PYENV, PYENV_ROOT, PYENV_HOME and the user PATH. */
const PYENV_INSTALL = [
  'if (Get-Command pyenv -ErrorAction SilentlyContinue) {',
  '  Invoke-Native pyenv update',
  '} else {',
  "  $f = Join-Path ([IO.Path]::GetTempPath()) 'install-pyenv-win.ps1'",
  `  Invoke-WebRequest -UseBasicParsing -Uri '${INSTALLER_URL}' -OutFile $f`,
  '  & $f',
  '  Remove-Item -LiteralPath $f -Force',
  "  foreach ($n in 'PYENV', 'PYENV_ROOT', 'PYENV_HOME') { Set-Item -LiteralPath \"Env:$n\" -Value ([Environment]::GetEnvironmentVariable($n, 'User')) }",
  '  Update-SessionPath',
  '}',
  'Invoke-Native pyenv --version',
].join('\n');

/** How many stable 3.x minors back from the newest each choice goes (as on Linux). */
const MINORS_BACK: Record<string, number> = {
  latest: 0,
  'latest-1': 1,
  'latest-2': 2,
};

/** Newest patch of the stable CPython minor `back` minors below the newest in `pyenv install --list`. */
function pythonScript(back: number): string {
  const want = back + 1;
  return [
    // Plain X.Y.Z only: drops pre-releases and the -win32/-arm variants.
    "$list = @(& pyenv install --list | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^3\\.\\d+\\.\\d+$' } | Sort-Object { [version]$_ })",
    '$minors = @($list | ForEach-Object { ([version]$_).Minor } | Select-Object -Unique)',
    `if ($minors.Count -lt ${want}) { throw "pyenv: found $($minors.Count) stable CPython 3.x minor(s), need ${want}" }`,
    `$minor = $minors[$minors.Count - ${want}]`,
    '$ver = @($list | Where-Object { ([version]$_).Minor -eq $minor })[-1]',
    'Write-Output "pyenv: installing Python $ver"',
    'Invoke-Native pyenv install $ver',
    'Invoke-Native pyenv global $ver',
    'Invoke-Native pyenv version',
  ].join('\n');
}

/** Windows installer of `pyenv` (pyenv-win); metadata and options in toolchains/pyenv.ts. */
export const pyenvWindows: Installer = {
  async install(ic, choices) {
    const python = choiceString(choices, 'python');
    const back = MINORS_BACK[python];
    if (python !== 'none' && back === undefined)
      throw new Error(`pyenv: unsupported python choice: ${python}`);

    ic.logger.log('Installing pyenv-win');
    await ic.runner.asUser(PYENV_INSTALL, 'pyenv: install');
    if (back !== undefined) {
      ic.logger.log(`Installing Python (${python}) with pyenv`);
      await ic.runner.asUser(pythonScript(back), 'pyenv: python');
    }
  },
};
