import type { PowerShellFileId, TdPlatform } from '@dev-toolchain/term-config';
import {
  ArchiveIcon,
  GhostIcon,
  LayoutDashboardIcon,
  MonitorIcon,
  SquareTerminalIcon,
  TerminalIcon,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  /** Shown only when the inventory reports it (GNOME Terminal, zsh). */
  requires?: 'gnome-terminal' | 'zsh';
  /** Shown only on these platforms (every platform when absent). */
  platforms?: readonly TdPlatform[];
}

export interface NavGroup {
  label?: string;
  items: NavItem[];
}

const POSIX: readonly TdPlatform[] = ['linux', 'macos'];

/** The page of each PowerShell profile. */
export const POWERSHELL_ROUTES: Readonly<Record<PowerShellFileId, string>> = {
  powershell_profile: '/shells/powershell',
  pwsh_profile: '/shells/pwsh',
};

export const NAV: NavGroup[] = [
  { items: [{ path: '/', label: 'Overview', icon: LayoutDashboardIcon }] },
  {
    label: 'Terminals',
    items: [
      { path: '/ghostty', label: 'Ghostty', icon: GhostIcon, platforms: POSIX },
      {
        path: '/ptyxis',
        label: 'Ptyxis',
        icon: MonitorIcon,
        platforms: ['linux'],
      },
      {
        path: '/gnome-terminal',
        label: 'GNOME Terminal',
        icon: MonitorIcon,
        requires: 'gnome-terminal',
        platforms: ['linux'],
      },
      {
        path: '/windows-terminal',
        label: 'Windows Terminal',
        icon: MonitorIcon,
        platforms: ['windows'],
      },
    ],
  },
  {
    label: 'Shells',
    items: [
      {
        path: '/shells/bash',
        label: 'bash',
        icon: SquareTerminalIcon,
        platforms: POSIX,
      },
      {
        path: '/shells/zsh',
        label: 'zsh',
        icon: SquareTerminalIcon,
        requires: 'zsh',
        platforms: POSIX,
      },
      {
        path: POWERSHELL_ROUTES.powershell_profile,
        label: 'PowerShell 5.1',
        icon: SquareTerminalIcon,
        platforms: ['windows'],
      },
      {
        path: POWERSHELL_ROUTES.pwsh_profile,
        label: 'PowerShell 7',
        icon: SquareTerminalIcon,
        platforms: ['windows'],
      },
    ],
  },
  {
    label: 'Tools',
    items: [
      { path: '/terminal', label: 'Terminal', icon: TerminalIcon },
      { path: '/backups', label: 'Backups', icon: ArchiveIcon },
    ],
  },
];

/** The nav item that owns `path` (exact match, or the longest prefix). */
export function findNavItem(path: string): NavItem | undefined {
  const items = NAV.flatMap((g) => g.items);
  return (
    items.find((i) => i.path === path) ??
    items
      .filter((i) => i.path !== '/' && path.startsWith(`${i.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0]
  );
}
