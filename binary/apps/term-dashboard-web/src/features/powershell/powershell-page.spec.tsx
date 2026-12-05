// @vitest-environment jsdom
import {
  API_PATHS,
  type PowerShellFileView,
  type SavePreview,
  type TerminalInventory,
} from '@dev-toolchain/term-config';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { RouterProvider } from '../../app/router';
import { ShellDataProvider } from '../../app/shell-data';
import { ToastProvider } from '../../components/ui/toast';
import { TooltipProvider } from '../../components/ui/tooltip';
import { ApiContext, type ApiClient } from '../../lib/api';
import { PowerShellPage } from './powershell-page';
import {
  DEFAULT_CHOICE,
  normalizePowerShellModel,
  psReadLineValue,
  withPSReadLine,
} from './powershell-model';

vi.mock('../monaco/lazy-editors', () => ({
  LazyCodeEditor: (p: { value: string; ariaLabel: string }) => (
    <textarea aria-label={p.ariaLabel} value={p.value} readOnly />
  ),
  LazyDiffViewer: () => null,
}));

const PATH = 'C:\\Users\\u\\OneDrive\\Documents\\PowerShell\\profile.ps1';

const VIEW: PowerShellFileView = {
  fileId: 'pwsh_profile',
  label: 'PowerShell 7',
  path: PATH,
  exists: true,
  content: 'Import-Module posh-git\r\n',
  mtimeMs: 1000,
  block: {
    name: 'term-dashboard',
    present: false,
    startLine: null,
    endLine: null,
  },
  model: { aliases: [], env: [], psReadLine: {} },
};

const INVENTORY: TerminalInventory = {
  platform: 'windows',
  home: 'C:\\Users\\u',
  loginShell: null,
  ghostty: { installed: false, version: null, files: [] },
  terminals: [],
  shells: [],
  windowsTerminal: { files: [] },
  powershell: [
    {
      fileId: 'pwsh_profile',
      label: 'PowerShell 7',
      installed: false,
      binary: null,
      path: PATH,
      exists: true,
      managedBlock: false,
      lastBackup: null,
    },
  ],
  pty: { available: true, limited: ['x'] },
};

function fakeApi(posts: { path: string; body: unknown }[]): ApiClient {
  const get = async (path: string): Promise<unknown> => {
    if (path === API_PATHS.powershellFile('pwsh_profile')) return VIEW;
    if (path === API_PATHS.inventory) return INVENTORY;
    if (path === API_PATHS.health)
      return { app: 'term-dashboard', version: '0', pid: 1 };
    throw new Error(`unexpected GET ${path}`);
  };
  const preview: SavePreview = {
    fileId: 'pwsh_profile',
    path: PATH,
    diff: '+x',
    changed: true,
    check: { ok: true, argv: ['pwsh'], output: '' },
    baseMtimeMs: 1000,
    candidate: 'x',
  };
  return {
    token: 't',
    fetch: () => Promise.reject(new Error('unused')),
    request: (async (method: string, path: string, body?: unknown) => {
      if (method === 'GET') return get(path);
      posts.push({ path, body });
      return preview;
    }) as ApiClient['request'],
    get: get as ApiClient['get'],
    health: () => get(API_PATHS.health) as ReturnType<ApiClient['health']>,
    settings: () => Promise.reject(new Error('unused')),
    updateSettings: () => Promise.reject(new Error('unused')),
    inventory: () =>
      get(API_PATHS.inventory) as ReturnType<ApiClient['inventory']>,
  };
}

afterEach(cleanup);

describe('PowerShellPage', () => {
  it('shows the profile, notes a missing edition, and previews a Config save', async () => {
    const posts: { path: string; body: unknown }[] = [];
    window.history.replaceState(null, '', '/shells/pwsh');
    render(
      <RouterProvider>
        <TooltipProvider>
          <ToastProvider>
            <ApiContext.Provider value={fakeApi(posts)}>
              <ShellDataProvider>
                <PowerShellPage fileId="pwsh_profile" />
              </ShellDataProvider>
            </ApiContext.Provider>
          </ToastProvider>
        </TooltipProvider>
      </RouterProvider>,
    );
    await screen.findByRole('region', { name: 'PSReadLine' });
    expect(screen.getByText(PATH)).toBeTruthy();
    await screen.findByText(/PowerShell 7 is not installed/);

    fireEvent.change(screen.getByRole('textbox', { name: /Prompt/ }), {
      target: { value: '"> "' },
    });
    fireEvent.click(
      await screen.findByRole('button', { name: /Review and save/ }),
    );
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      path: API_PATHS.powershellConfig('preview'),
      body: {
        fileId: 'pwsh_profile',
        baseMtimeMs: 1000,
        model: { aliases: [], env: [], psReadLine: {}, prompt: '"> "' },
      },
    });
  });
});

describe('PowerShell form model', () => {
  it('maps PSReadLine options to choices and back, default removing them', () => {
    expect(psReadLineValue({}, 'editMode')).toBe(DEFAULT_CHOICE);
    expect(
      psReadLineValue({ historyNoDuplicates: false }, 'historyNoDuplicates'),
    ).toBe('off');
    expect(withPSReadLine({}, 'historyNoDuplicates', 'on')).toEqual({
      historyNoDuplicates: true,
    });
    expect(
      withPSReadLine({ editMode: 'Vi' }, 'editMode', DEFAULT_CHOICE),
    ).toEqual({});
  });

  it('normalizes an empty prompt and extra away', () => {
    expect(
      normalizePowerShellModel({
        aliases: [],
        env: [],
        prompt: '',
        extra: [],
        psReadLine: { bellStyle: 'None', editMode: 'Emacs' },
      }),
    ).toEqual({
      aliases: [],
      env: [],
      psReadLine: { bellStyle: 'None', editMode: 'Emacs' },
    });
  });
});
