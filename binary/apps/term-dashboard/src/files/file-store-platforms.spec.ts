import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PLATFORM_FILE_IDS, type FileId } from '@dev-toolchain/term-config';
import { HttpError } from '../errors';
import { createActivityBus } from '../exec/activity-bus';
import {
  ProcessCommandRunner,
  RecordingCommandRunner,
  type CommandRunner,
} from '../exec/command-runner';
import { resolveDirs } from '../system/environment';
import {
  createSandbox,
  haveBinaries,
  insideSandbox,
  type Sandbox,
} from '../testing/sandbox';
import { FileStore, POWERSHELL_PARSE_COMMAND } from './file-store';

const hasWindowsPowerShell =
  process.platform === 'win32' && (await haveBinaries('powershell.exe'));

let sbx: Sandbox;
beforeEach(async () => {
  sbx = await createSandbox('td-files-os-');
});
afterEach(() => sbx.cleanup());

const windowsStore = (runner: CommandRunner = new RecordingCommandRunner()) =>
  new FileStore(
    resolveDirs(
      {
        ...sbx.env,
        APPDATA: join(sbx.home, 'AppData', 'Roaming'),
        LOCALAPPDATA: join(sbx.home, 'AppData', 'Local'),
      },
      sbx.home,
      { platform: 'windows', documents: sbx.documents },
    ),
    runner,
  );

async function status(promise: Promise<unknown> | (() => unknown)) {
  try {
    await (typeof promise === 'function' ? promise() : promise);
  } catch (error) {
    return (error as HttpError).status;
  }
  return null;
}

describe('FileStore paths per platform', () => {
  it('puts every Windows file inside the sandbox: profiles under Documents, Windows Terminal under LOCALAPPDATA', () => {
    const store = windowsStore();
    const paths = PLATFORM_FILE_IDS.windows.map((id) => store.pathOf(id));
    expect(insideSandbox(sbx, ...paths)).toBe(true);
    expect(store.pathOf('powershell_profile')).toBe(
      join(sbx.documents, 'WindowsPowerShell', 'profile.ps1'),
    );
    expect(store.pathOf('pwsh_profile')).toBe(
      join(sbx.documents, 'PowerShell', 'profile.ps1'),
    );
    const local = join(sbx.home, 'AppData', 'Local');
    expect(store.pathOf('windows-terminal')).toBe(
      join(
        local,
        'Packages',
        'Microsoft.WindowsTerminal_8wekyb3d8bbwe',
        'LocalState',
        'settings.json',
      ),
    );
    expect(store.pathOf('windows-terminal-preview')).toBe(
      join(
        local,
        'Packages',
        'Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe',
        'LocalState',
        'settings.json',
      ),
    );
    expect(store.pathOf('windows-terminal-unpackaged')).toBe(
      join(local, 'Microsoft', 'Windows Terminal', 'settings.json'),
    );
    expect(store.backupsDir).toBe(
      join(sbx.home, 'AppData', 'Roaming', 'term-dashboard', 'backups'),
    );
  });

  it('keeps settings and backups in the sandbox on every platform', () => {
    for (const platform of ['linux', 'macos', 'windows'] as const) {
      const dirs = resolveDirs(sbx.env, sbx.home, {
        platform,
        documents: sbx.documents,
      });
      const store = new FileStore(dirs, new RecordingCommandRunner());
      const paths = PLATFORM_FILE_IDS[platform].map((id) => store.pathOf(id));
      expect(insideSandbox(sbx, ...paths, dirs.configHome, dirs.backups)).toBe(
        true,
      );
    }
  });

  it('adds the Application Support Ghostty files on macOS', () => {
    const store = new FileStore(
      resolveDirs(sbx.env, sbx.home, { platform: 'macos' }),
      new RecordingCommandRunner(),
    );
    const support = join(
      sbx.home,
      'Library',
      'Application Support',
      'com.mitchellh.ghostty',
    );
    expect(store.pathOf('ghostty-macos')).toBe(join(support, 'config.ghostty'));
    expect(store.pathOf('ghostty-macos-legacy')).toBe(join(support, 'config'));
  });

  it("refuses another platform's files with 404", async () => {
    const linux = new FileStore(
      resolveDirs(sbx.env, sbx.home),
      new RecordingCommandRunner(),
    );
    for (const id of [
      'powershell_profile',
      'windows-terminal',
      'ghostty-macos',
    ] as FileId[]) {
      expect(await status(() => linux.pathOf(id))).toBe(404);
      expect(await status(linux.read(id))).toBe(404);
    }
    expect(await status(() => windowsStore().pathOf('bashrc'))).toBe(404);
  });

  it('answers 503 for a PowerShell profile when Documents is unknown', async () => {
    const store = new FileStore(
      resolveDirs(sbx.env, sbx.home, { platform: 'windows', documents: null }),
      new RecordingCommandRunner(),
    );
    expect(await status(store.read('pwsh_profile'))).toBe(503);
  });
});

describe('FileStore checks for Windows files', () => {
  const wtDir = () =>
    join(sbx.home, 'AppData', 'Local', 'Microsoft', 'Windows Terminal');

  it('parses Windows Terminal settings in-process and refuses broken JSONC (422)', async () => {
    const runner = new RecordingCommandRunner();
    const store = windowsStore(runner);
    await mkdir(wtDir(), { recursive: true });
    const ok = await store.check(
      'windows-terminal-unpackaged',
      '// comment\n{ "a": 1, }\n',
    );
    expect(ok).toEqual({ ok: true, argv: [], output: '' });
    const bad = await store.check('windows-terminal-unpackaged', '{ "a": }');
    expect(bad.ok).toBe(false);
    expect(bad.output).toContain('line 1, column 8');
    const error = await store
      .write('windows-terminal-unpackaged', '{', { baseMtimeMs: null })
      .catch((e: unknown) => e as HttpError);
    expect(error).toMatchObject({ status: 422 });
    expect((error as HttpError).message).toContain('JSON check failed');
    expect(runner.calls).toEqual([]);
  });

  it('runs the PowerShell parser of each edition, with the file in the environment', async () => {
    const runner = new RecordingCommandRunner(() => ({ code: 0 }));
    const store = windowsStore(runner);
    await store.check('powershell_profile', 'Write-Output 1\n');
    await store.check('pwsh_profile', 'Write-Output 1\n');
    const [ps51, ps7] = runner.calls;
    expect(ps51.argv).toEqual([
      'powershell.exe',
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      POWERSHELL_PARSE_COMMAND,
    ]);
    expect(ps7.argv[0]).toBe('pwsh');
    // The temp file reaches PowerShell through TD_CHECK_FILE only.
    expect(ps51.opts.env?.['TD_CHECK_FILE']).toMatch(
      /profile\.ps1\.td-[0-9a-f]+\.tmp$/,
    );
    expect(POWERSHELL_PARSE_COMMAND).not.toContain('"');
  });

  it.runIf(hasWindowsPowerShell)(
    'refuses a profile Windows PowerShell cannot parse, and saves one it can',
    async () => {
      const store = windowsStore(
        new ProcessCommandRunner(createActivityBus(), sbx.env),
      );
      const bad = await store.check('powershell_profile', 'function x {\n');
      expect(bad.ok).toBe(false);
      expect(bad.output).toMatch(/^line \d+: /m);
      const saved = await store.write(
        'powershell_profile',
        '\uFEFFSet-Alias ll Get-ChildItem\r\n',
        { baseMtimeMs: null },
      );
      expect(saved.check.ok).toBe(true);
      expect(
        await readFile(
          join(sbx.documents, 'WindowsPowerShell', 'profile.ps1'),
          'utf8',
        ),
      ).toBe('\uFEFFSet-Alias ll Get-ChildItem\r\n');
      // A second save replaces the file and keeps a backup inside the sandbox.
      const again = await store.write(
        'powershell_profile',
        'Set-Alias l ls\r\n',
        {
          baseMtimeMs: saved.mtimeMs,
        },
      );
      expect(insideSandbox(sbx, again.backup?.path as string)).toBe(true);
    },
  );
});
