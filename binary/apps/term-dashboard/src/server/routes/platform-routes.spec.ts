import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  API_PATHS,
  type PowerShellFileView,
  type SavePreview,
  type SaveResult,
  type TdPlatform,
  type TerminalInventory,
  type WindowsTerminalView,
} from '@dev-toolchain/term-config';
import { RecordingCommandRunner } from '../../exec/command-runner';
import {
  createSandbox,
  insideSandbox,
  type Sandbox,
} from '../../testing/sandbox';
import { createApp } from '../app';
import { createServices } from '../services';
import { createSessionStore } from '../session';

const PORT = 4777;
const WT_FIXTURE = join(
  import.meta.dirname,
  '../../../../../libs/term-config/src/__fixtures__/windows-terminal-settings.jsonc.txt',
);
const CMD = '{0caa0dad-35be-5f56-a8ff-afceeeaa6101}';

let sbx: Sandbox;
let runner: RecordingCommandRunner;

/** The app as a given platform sees it, over the sandbox. */
function appFor(platform: TdPlatform) {
  const session = createSessionStore();
  const token = session.redeemLaunchCode(session.mintLaunchCode()) as string;
  const env = {
    ...sbx.env,
    APPDATA: join(sbx.home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(sbx.home, 'AppData', 'Local'),
  };
  const app = createApp({
    session,
    policy: { port: () => PORT },
    version: '0.0.0',
    pid: 1,
    webRoot: null,
    services: createServices({
      env,
      home: sbx.home,
      platform,
      documents: sbx.documents,
      runner,
      loginShell: () => null,
    }),
  });
  return (path: string, init: RequestInit = {}) =>
    app.request(path, {
      ...init,
      headers: {
        host: `127.0.0.1:${PORT}`,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...(init.headers as Record<string, string>),
      },
    });
}

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  body: JSON.stringify(body),
});

beforeEach(async () => {
  sbx = await createSandbox('td-proutes-');
  // Every syntax check passes; no terminal program is installed.
  runner = new RecordingCommandRunner((argv) =>
    ['ghostty', 'gsettings', 'ptyxis', 'gnome-terminal'].includes(argv[0])
      ? { code: null, notFound: true }
      : undefined,
  );
});
afterEach(() => sbx.cleanup());

describe('inventory per platform', () => {
  it('reports only Windows things on Windows, all inside the sandbox', async () => {
    const res = await appFor('windows')(API_PATHS.inventory);
    expect(res.status).toBe(200);
    const inv = (await res.json()) as TerminalInventory;
    expect(inv.platform).toBe('windows');
    expect(inv.terminals).toEqual([]);
    expect(inv.shells).toEqual([]);
    expect(inv.ghostty).toEqual({ installed: false, version: null, files: [] });
    expect(
      inv.windowsTerminal?.files.map((f) => [f.id, f.label, f.exists]),
    ).toEqual([
      ['windows-terminal', 'Windows Terminal', false],
      ['windows-terminal-preview', 'Windows Terminal Preview', false],
      ['windows-terminal-unpackaged', 'Windows Terminal (unpackaged)', false],
    ]);
    expect(inv.powershell?.map((p) => [p.fileId, p.label])).toEqual([
      ['powershell_profile', 'Windows PowerShell 5.1'],
      ['pwsh_profile', 'PowerShell 7'],
    ]);
    const paths = [
      ...(inv.windowsTerminal?.files ?? []).map((f) => f.path),
      ...(inv.powershell ?? []).map((p) => p.path),
    ];
    expect(insideSandbox(sbx, ...paths)).toBe(true);
    expect(inv.pty.available).toBe(true);
    expect(inv.pty.limited?.length).toBeGreaterThan(0);
    // Nothing Linux- or Ghostty-specific ran.
    expect(runner.calls.map((c) => c.argv[0])).toEqual([]);
  });

  it('lists four Ghostty files and no gsettings terminals on macOS', async () => {
    const inv = (await (
      await appFor('macos')(API_PATHS.inventory)
    ).json()) as TerminalInventory;
    expect(inv.platform).toBe('macos');
    expect(inv.ghostty.files.map((f) => f.id)).toEqual([
      'ghostty',
      'ghostty-legacy',
      'ghostty-macos',
      'ghostty-macos-legacy',
    ]);
    expect(inv.terminals).toEqual([]);
    expect(inv.shells.map((s) => s.shell)).toEqual(['bash', 'zsh']);
    expect(inv.windowsTerminal).toBeNull();
    expect(inv.powershell).toEqual([]);
    expect(runner.calls.some((c) => c.argv[0] === 'gsettings')).toBe(false);
  });

  it("refuses another platform's files", async () => {
    const win = appFor('windows');
    expect((await win(API_PATHS.shellFile('bash', 'bashrc'))).status).toBe(404);
    const linux = appFor('linux');
    expect((await linux(API_PATHS.powershellFile('pwsh_profile'))).status).toBe(
      404,
    );
    expect(
      (await linux(API_PATHS.windowsTerminal('windows-terminal'))).status,
    ).toBe(404);
  });
});

describe('PowerShell profile routes', () => {
  const profile = () => join(sbx.documents, 'PowerShell', 'profile.ps1');
  const model = {
    aliases: [{ name: 'gs', command: 'git status' }],
    env: [{ name: 'EDITOR', value: "code --wait 'x'" }],
    psReadLine: { editMode: 'Emacs' },
  };

  it('creates a profile with the managed block and a byte order mark', async () => {
    const req = appFor('windows');
    const view = (await (
      await req(API_PATHS.powershellFile('pwsh_profile'))
    ).json()) as PowerShellFileView;
    expect(view).toMatchObject({
      fileId: 'pwsh_profile',
      label: 'PowerShell 7',
      path: profile(),
      exists: false,
      model: { aliases: [], env: [], psReadLine: {} },
    });
    const preview = (await (
      await req(
        API_PATHS.powershellConfig('preview'),
        post({ fileId: 'pwsh_profile', model }),
      )
    ).json()) as SavePreview;
    expect(preview.check.argv[0]).toBe('pwsh');
    const res = await req(
      API_PATHS.powershellConfig('save'),
      post({ fileId: 'pwsh_profile', model, baseMtimeMs: null }),
    );
    expect(res.status).toBe(200);
    const text = await readFile(profile(), 'utf8');
    expect(text.startsWith('\uFEFF# >>> term-dashboard >>>\n')).toBe(true);
    expect(text).toContain("$env:EDITOR = 'code --wait ''x'''");
    const again = (await (
      await req(API_PATHS.powershellFile('pwsh_profile'))
    ).json()) as PowerShellFileView;
    expect(again.model).toEqual(model);
    expect(again.block.present).toBe(true);
  });

  it('keeps the rest of an existing CRLF profile, and answers 409 to a stale save', async () => {
    const req = appFor('windows');
    const file = join(sbx.documents, 'WindowsPowerShell', 'profile.ps1');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'Import-Module posh-git\r\n');
    const view = (await (
      await req(API_PATHS.powershellFile('powershell_profile'))
    ).json()) as PowerShellFileView;
    const saved = (await (
      await req(
        API_PATHS.powershellConfig('save'),
        post({
          fileId: 'powershell_profile',
          model,
          baseMtimeMs: view.mtimeMs,
        }),
      )
    ).json()) as SaveResult;
    const text = await readFile(file, 'utf8');
    expect(text.startsWith('Import-Module posh-git\r\n')).toBe(true);
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
    expect(saved.backup).not.toBeNull();
    expect(insideSandbox(sbx, saved.backup?.path as string)).toBe(true);
    await utimes(file, new Date(), new Date(Date.now() + 5000));
    const stale = await req(
      API_PATHS.powershellConfig('save'),
      post({ fileId: 'powershell_profile', model, baseMtimeMs: saved.mtimeMs }),
    );
    expect(stale.status).toBe(409);
  });

  it('validates the model and the file id', async () => {
    const req = appFor('windows');
    const bad = await req(
      API_PATHS.powershellConfig('preview'),
      post({
        fileId: 'pwsh_profile',
        model: { ...model, aliases: [{ name: 'a b', command: 'x' }] },
      }),
    );
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { detail: string }).detail).toContain(
      'invalid alias name',
    );
    expect(
      (
        await req(
          API_PATHS.powershellConfig('preview'),
          post({ fileId: 'bashrc', model }),
        )
      ).status,
    ).toBe(400);
    expect((await req('/api/powershell/files/..%2Fsecret')).status).toBe(400);
  });
});

describe('Windows Terminal routes', () => {
  const settings = () =>
    join(
      sbx.home,
      'AppData',
      'Local',
      'Packages',
      'Microsoft.WindowsTerminal_8wekyb3d8bbwe',
      'LocalState',
      'settings.json',
    );

  async function install() {
    await mkdir(dirname(settings()), { recursive: true });
    await writeFile(settings(), await readFile(WT_FIXTURE, 'utf8'));
  }

  it('reads profiles and schemes, and saves an appearance edit keeping comments', async () => {
    await install();
    const req = appFor('windows');
    const view = (await (
      await req(API_PATHS.windowsTerminal('windows-terminal'))
    ).json()) as WindowsTerminalView;
    expect(view.exists).toBe(true);
    expect(view.profiles.map((p) => p.name)).toEqual([
      'Windows PowerShell',
      'Command Prompt',
      'Azure Cloud Shell',
    ]);
    const edits = [
      {
        op: 'set',
        target: { kind: 'profile', guid: CMD },
        key: 'opacity',
        value: 80,
      },
      {
        op: 'set',
        target: { kind: 'defaults' },
        key: 'colorScheme',
        value: 'Catppuccin Mocha',
      },
    ];
    const preview = (await (
      await req(
        API_PATHS.windowsTerminalAction('windows-terminal', 'preview'),
        post({ edits }),
      )
    ).json()) as SavePreview;
    expect(preview.diff).toContain('+                "opacity": 80');
    expect(preview.check).toEqual({ ok: true, argv: [], output: '' });
    const res = await req(
      API_PATHS.windowsTerminalAction('windows-terminal', 'save'),
      post({ edits, baseMtimeMs: view.mtimeMs }),
    );
    expect(res.status).toBe(200);
    const text = await readFile(settings(), 'utf8');
    expect(text).toContain('// the classic shell');
    expect(text).toContain('"colorScheme": "Catppuccin Mocha"');
  });

  it('answers 409 when Windows Terminal rewrote the file, 422 before it exists', async () => {
    const req = appFor('windows');
    const edits = [{ op: 'removeScheme', name: 'Catppuccin Mocha' }];
    const missing = await req(
      API_PATHS.windowsTerminalAction('windows-terminal', 'save'),
      post({ edits, baseMtimeMs: null }),
    );
    expect(missing.status).toBe(422);
    await install();
    const view = (await (
      await req(API_PATHS.windowsTerminal('windows-terminal'))
    ).json()) as WindowsTerminalView;
    await utimes(settings(), new Date(), new Date(Date.now() + 5000));
    const stale = await req(
      API_PATHS.windowsTerminalAction('windows-terminal', 'save'),
      post({ edits, baseMtimeMs: view.mtimeMs }),
    );
    expect(stale.status).toBe(409);
  });

  it('refuses keys td does not edit, unknown profiles and bad bodies', async () => {
    await install();
    const req = appFor('windows');
    const preview = (body: unknown) =>
      req(
        API_PATHS.windowsTerminalAction('windows-terminal', 'preview'),
        post(body),
      );
    expect(
      (
        await preview({
          edits: [
            {
              op: 'set',
              target: { kind: 'defaults' },
              key: 'commandline',
              value: 'cmd',
            },
          ],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await preview({
          edits: [
            {
              op: 'set',
              target: {
                kind: 'profile',
                guid: '{00000000-0000-0000-0000-000000000000}',
              },
              key: 'opacity',
              value: 1,
            },
          ],
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await preview({
          edits: [
            {
              op: 'set',
              target: { kind: 'defaults' },
              key: 'opacity',
              value: { x: 1 },
            },
          ],
        })
      ).status,
    ).toBe(400);
    expect((await preview({ edits: [] })).status).toBe(400);
    expect((await req('/api/windows-terminal/settings.json')).status).toBe(400);
    const save = await req(
      API_PATHS.windowsTerminalAction('windows-terminal', 'save'),
      post({ edits: [{ op: 'removeScheme', name: 'Catppuccin Mocha' }] }),
    );
    expect(save.status).toBe(400); // baseMtimeMs is required to save
  });
});
