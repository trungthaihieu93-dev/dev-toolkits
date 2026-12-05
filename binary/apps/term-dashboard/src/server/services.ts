import { userInfo } from 'node:os';
import { join } from 'node:path';
import type { TdPlatform } from '@dev-toolchain/term-config';
import { createActivityBus, type ActivityBus } from '../exec/activity-bus';
import {
  ProcessCommandRunner,
  type CommandRunner,
} from '../exec/command-runner';
import { FileStore } from '../files/file-store';
import { GhosttyService } from '../ghostty/ghostty-service';
import { GSettingsService } from '../gsettings/gsettings-service';
import { PtyManager } from '../pty/pty-manager';
import { SettingsStore } from '../settings/settings-store';
import { PowerShellService } from '../shell/powershell-service';
import { ShellService } from '../shell/shell-service';
import { resolveDirs, type Dirs, type Env } from '../system/environment';
import { WindowsTerminalService } from '../windows-terminal/windows-terminal-service';

/** Everything the API routes use. */
export interface Services {
  platform: TdPlatform;
  env: Env;
  dirs: Dirs;
  bus: ActivityBus;
  runner: CommandRunner;
  files: FileStore;
  settings: SettingsStore;
  shells: ShellService;
  gsettings: GSettingsService;
  ghostty: GhosttyService;
  powershell: PowerShellService;
  windowsTerminal: WindowsTerminalService;
  pty: PtyManager;
  /** Login shell from the passwd database (NSS), or null. */
  loginShell: () => string | null;
  /** Ends every PTY session. */
  close(): Promise<void>;
}

export interface ServicesOptions {
  env: Env;
  home: string;
  /** Defaults to Linux. */
  platform?: TdPlatform;
  /**
   * Windows Documents folder (PowerShell profiles). Production resolves it
   * with `[Environment]::GetFolderPath('MyDocuments')` (see
   * `processIdentity`); tests pass a sandbox folder.
   */
  documents?: string | null;
  bus?: ActivityBus;
  runner?: CommandRunner;
  loginShell?: () => string | null;
}

export function passwdShell(): string | null {
  try {
    const shell = userInfo().shell;
    return shell && shell.startsWith('/') ? shell : null;
  } catch {
    return null;
  }
}

/** The Terminal page's shell when settings name none. */
export function defaultShell(
  platform: TdPlatform,
  env: Env,
  loginShell: string | null,
): string {
  if (platform === 'windows') {
    const root = env['SystemRoot'] ?? env['SYSTEMROOT'] ?? 'C:\\Windows';
    return join(
      root,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
  }
  return (
    loginShell ?? (env['SHELL']?.startsWith('/') ? env['SHELL'] : '/bin/sh')
  );
}

export function createServices(opts: ServicesOptions): Services {
  const env = opts.env;
  const platform = opts.platform ?? 'linux';
  const dirs = resolveDirs(env, opts.home, {
    platform,
    documents: opts.documents,
  });
  const bus = opts.bus ?? createActivityBus();
  const runner = opts.runner ?? new ProcessCommandRunner(bus, env);
  const files = new FileStore(dirs, runner);
  const settings = new SettingsStore(dirs.configHome);
  const loginShell =
    opts.loginShell ?? (platform === 'windows' ? () => null : passwdShell);
  const pty = new PtyManager({
    runner,
    env,
    home: dirs.home,
    platform,
    shell: async () =>
      (await settings.read()).terminalShell ??
      defaultShell(platform, env, loginShell()),
  });
  return {
    platform,
    env,
    dirs,
    bus,
    runner,
    files,
    settings,
    shells: new ShellService(files, env, dirs.home),
    gsettings: new GSettingsService(runner, files, dirs, env),
    ghostty: new GhosttyService(runner, files, platform),
    powershell: new PowerShellService(files, env),
    windowsTerminal: new WindowsTerminalService(files),
    pty,
    loginShell,
    close: () => pty.closeAll(),
  };
}
