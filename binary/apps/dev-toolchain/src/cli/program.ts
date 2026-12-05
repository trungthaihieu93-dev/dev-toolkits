import { Command, CommanderError } from 'commander';
import type { Platform, TextSink } from '@dev-toolchain/core';
import { platformCatalog } from '@dev-toolchain/toolchains';
import pkg from '../../package.json' with { type: 'json' };
import { EXIT, runInstall, type InstallDeps } from './install';
import { listJson, listText } from './list';
import { isPromptAbort } from './prompts';
import { parseRunConfig, UsageError, type InstallFlags } from './options';

export interface ProgramDeps extends InstallDeps {
  err: TextSink;
}

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

/**
 * Flags of the `install` subcommand. Commander lets the root command consume
 * its own options anywhere on the line (before or after `install`), so they
 * land on the root and/or the subcommand: merge both, concatenating the
 * repeatable --opt values (root ones first).
 */
function installFlags(cmd: Command): InstallFlags {
  const root = cmd.parent?.opts<InstallFlags>() ?? {};
  const own = cmd.opts<InstallFlags>();
  const opt = [...(root.opt ?? []), ...(own.opt ?? [])];
  return {
    ...cmd.optsWithGlobals<InstallFlags>(),
    ...(opt.length > 0 ? { opt } : {}),
  };
}

/** Install flags, shared by the root command and its `install` alias. */
function withInstallOptions(cmd: Command): Command {
  return cmd
    .argument(
      '[ids...]',
      'toolchain ids (comma or space separated); see `list`',
    )
    .option('--all', 'select every toolchain')
    .option('--only <ids>', 'comma-separated toolchain ids (same as [ids...])')
    .option(
      '--opt <key=value>',
      'set a sub-option, repeatable (e.g. --opt java.jdk=17,21 --opt java.addons=maven,gradle)',
      collect,
    )
    .option(
      '--defaults',
      'accept defaults for every sub-option (no option prompts)',
    )
    .option(
      '--user <name>',
      'target user (Linux and macOS, only when running as root)',
    )
    .option('-y, --yes', 'skip confirmations, incl. the Android SDK licenses')
    .option(
      '--dry-run',
      'print the root/user scripts that would run; change nothing',
    );
}

/**
 * Parse `argv` (user arguments only, without node and script path) and run the
 * matching command. Never calls process.exit; returns the exit code instead.
 */
export async function run(
  argv: readonly string[],
  deps: ProgramDeps,
): Promise<number> {
  let code: number = EXIT.ok;
  const install = async (ids: string[], flags: InstallFlags) => {
    let platform: Platform;
    try {
      platform = deps.detectPlatform();
    } catch (error) {
      deps.logger.error(error instanceof Error ? error.message : String(error));
      code = EXIT.failed;
      return;
    }
    code = await runInstall(
      parseRunConfig(ids, flags, deps.catalog, platform.os),
      { ...deps, detectPlatform: () => platform },
    );
  };

  const program = new Command()
    .name('dev-toolchain')
    .description(pkg.description)
    .version(pkg.version, '-v, --version', 'print the CLI version')
    .exitOverride()
    .configureOutput({
      writeOut: (s) => void deps.out.write(s),
      writeErr: (s) => void deps.err.write(s),
    })
    .showHelpAfterError('(run dev-toolchain --help for usage)')
    .addHelpText(
      'after',
      [
        '',
        'Examples:',
        '  dev-toolchain                                   pick toolchains interactively',
        '  dev-toolchain --only java,go --opt java.jdk=17,21 --opt java.addons=maven,gradle -y',
        '  dev-toolchain --all --defaults --dry-run',
        '  dev-toolchain list --json',
        '',
        'Runs on Linux (apt, dnf, pacman), macOS (Homebrew) and Windows (winget, PowerShell).',
        'On Windows, cpp, docker and nvm-bun need a terminal opened with "Run as administrator".',
        '',
        'Exit codes: 0 success, 1 a toolchain failed, 2 usage error, 130 cancelled.',
      ].join('\n'),
    );
  withInstallOptions(program).action(install);

  withInstallOptions(
    program
      .command('install')
      .description('install toolchains (the default command)'),
  ).action((ids: string[], _flags: InstallFlags, cmd: Command) =>
    install(ids, installFlags(cmd)),
  );

  program
    .command('list')
    .description(
      'list the toolchains, options and add-ons of this platform (--json: every platform)',
    )
    .option('--json', 'print JSON for every platform, with their platforms')
    .action((flags: { json?: boolean }) => {
      if (flags.json) {
        deps.out.write(listJson(deps.catalog));
        return;
      }
      let os: Platform['os'] | undefined;
      try {
        os = deps.detectPlatform().os;
      } catch {
        os = undefined;
      }
      deps.out.write(
        listText(os ? platformCatalog(os, deps.catalog) : deps.catalog),
      );
    });

  try {
    await program.parseAsync([...argv], { from: 'user' });
    return code;
  } catch (error) {
    if (error instanceof CommanderError) {
      // Help and version exit 0; every other commander error is a usage error.
      return error.exitCode === 0 ? EXIT.ok : EXIT.usage;
    }
    if (error instanceof UsageError) {
      deps.logger.error(
        `${error.message} (run dev-toolchain --help for usage)`,
      );
      return EXIT.usage;
    }
    if (isPromptAbort(error)) {
      deps.logger.error('cancelled');
      return EXIT.aborted;
    }
    throw error;
  }
}
