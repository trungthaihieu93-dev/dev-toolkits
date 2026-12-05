import { spawnSync } from 'node:child_process';
import {
  brewInstall,
  pkgFor,
  pkgInstall,
  WINGET_OK_CODES,
  wingetInstall,
} from './packages';
import { powershellHost, powershellSyntaxErrors } from './powershell';
import { aptInstall } from './shell';

const hasBash =
  process.platform !== 'win32' && spawnSync('bash', ['--version']).status === 0;
const bashN = (script: string) =>
  spawnSync('bash', ['-n', '-c', script]).status;

describe('pkgInstall', () => {
  it('keeps the apt text byte-identical and runs Linux managers as root', () => {
    expect(pkgInstall('apt', ['git', 'curl'])).toEqual({
      as: 'root',
      script: aptInstall(['git', 'curl']),
    });
    expect(pkgInstall('dnf', ['git']).as).toBe('root');
    expect(pkgInstall('pacman', ['git']).as).toBe('root');
  });

  it('uses the same per-package fallback for dnf and pacman', () => {
    expect(pkgInstall('dnf', ['gcc', "it's"]).script).toBe(
      [
        "if ! dnf install -y 'gcc' 'it'\\''s'; then",
        "  printf '\\033[1;33m[warn]\\033[0m %s\\n' 'bulk install failed, retrying package by package' >&2",
        "  for p in 'gcc' 'it'\\''s'; do",
        `    dnf install -y "$p" || printf '\\033[1;33m[warn]\\033[0m %s\\n' "skipped: $p" >&2`,
        '  done',
        'fi',
      ].join('\n'),
    );
    expect(pkgInstall('pacman', ['gcc']).script).toContain(
      "pacman -S --needed --noconfirm 'gcc'",
    );
  });

  it('runs brew and winget as the user', () => {
    expect(pkgInstall('brew', ['go']).as).toBe('user');
    expect(pkgInstall('winget', ['GoLang.Go']).as).toBe('user');
  });

  it.runIf(hasBash)('produces bash that parses', () => {
    for (const pm of ['apt', 'dnf', 'pacman', 'brew'] as const)
      expect(bashN(pkgInstall(pm, ['a', 'b c']).script), pm).toBe(0);
  });
});

describe('brewInstall', () => {
  it('installs formulae and casks separately', () => {
    const script = brewInstall(['go', 'cask:docker']);
    expect(script).toContain("if ! brew install 'go'; then");
    expect(script).toContain("if ! brew install --cask 'docker'; then");
    expect(() => brewInstall([])).toThrow('at least one package');
  });
});

describe('wingetInstall', () => {
  it('installs each id non-interactively and tolerates "already installed"', () => {
    const script = wingetInstall([
      { id: 'GoLang.Go' },
      { id: 'Docker.DockerDesktop', scope: 'machine' },
    ]);
    expect(script).toContain(
      "& winget install --id 'GoLang.Go' --exact --scope user --silent --accept-source-agreements --accept-package-agreements --disable-interactivity",
    );
    expect(script).toContain(
      "--id 'Docker.DockerDesktop' --exact --scope machine",
    );
    expect(script).toContain(`@(${WINGET_OK_CODES.join(', ')})`);
    expect(script.endsWith('Update-SessionPath')).toBe(true);
  });

  it('rejects ids that are not plain winget ids', () => {
    expect(() => wingetInstall([{ id: "x'; Remove-Item C:\\" }])).toThrow(
      'invalid winget id',
    );
    expect(() => wingetInstall([])).toThrow('at least one package');
  });

  it.runIf(powershellHost())('parses as PowerShell', () => {
    expect(powershellSyntaxErrors(wingetInstall([{ id: 'Git.Git' }]))).toEqual(
      [],
    );
  });
});

describe('pkgFor', () => {
  const map = { apt: ['openjdk-21-jdk'], dnf: ['java-21-openjdk-devel'] };
  it('picks the names of the current manager or explains the gap', () => {
    expect(pkgFor('dnf', map, 'java')).toEqual(['java-21-openjdk-devel']);
    expect(() => pkgFor('pacman', map, 'java')).toThrow(
      'java has no pacman packages',
    );
    expect(() => pkgFor(undefined, map, 'java')).toThrow(
      'no apt, dnf or pacman found',
    );
  });
});
