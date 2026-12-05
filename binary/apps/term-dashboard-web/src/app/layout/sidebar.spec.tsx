// @vitest-environment jsdom
import type { TdPlatform } from '@dev-toolchain/term-config';
import { cleanup, render, screen } from '@testing-library/react';
import { RouterProvider } from '../router';
import { SidebarNav } from './sidebar';

afterEach(cleanup);

function links(platform: TdPlatform | null) {
  render(
    <RouterProvider>
      <SidebarNav features={{ gnomeTerminal: true, zsh: true, platform }} />
    </RouterProvider>,
  );
  return screen.getAllByRole('link').map((a) => a.textContent);
}

describe('SidebarNav per platform', () => {
  it('shows the Linux terminals and shells on Linux', () => {
    expect(links('linux')).toEqual([
      'Overview',
      'Ghostty',
      'Ptyxis',
      'GNOME Terminal',
      'bash',
      'zsh',
      'Terminal',
      'Backups',
    ]);
  });

  it('shows Ghostty and the shells on macOS, no gsettings terminals', () => {
    expect(links('macos')).toEqual([
      'Overview',
      'Ghostty',
      'bash',
      'zsh',
      'Terminal',
      'Backups',
    ]);
  });

  it('shows Windows Terminal and both PowerShell editions on Windows', () => {
    expect(links('windows')).toEqual([
      'Overview',
      'Windows Terminal',
      'PowerShell 5.1',
      'PowerShell 7',
      'Terminal',
      'Backups',
    ]);
  });

  it('shows only the shared pages until the platform is known', () => {
    expect(links(null)).toEqual(['Overview', 'Terminal', 'Backups']);
  });
});
