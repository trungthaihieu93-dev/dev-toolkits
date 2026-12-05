# AGENTS.md

Guide for AI agents (and humans) working in this repository. It is the single
source of truth; `CLAUDE.md` imports it. User-facing CLI behaviour lives in
`binary/apps/dev-toolchain/README.md`; do not restate it here.

## Purpose

`dev-toolchain` is an interactive installer for developer toolchains on
Linux (apt, dnf, pacman), macOS (Homebrew) and Windows (winget, PowerShell),
published to npm and run with `npx dev-toolchain` or `bunx dev-toolchain`. It
started as a TypeScript port of `linux/install-toolchains.sh` and keeps its
toolchain ids and Linux rc/profile markers, plus per-toolchain sub-options,
add-ons, `--dry-run` and one installer per OS.

The workspace also holds `td` (npm package `dev-term-dashboard`, private and
not released yet): a local web dashboard for terminal and shell configuration
on Linux (Ghostty, Ptyxis/GNOME Terminal, bash/zsh), macOS (Ghostty, bash/zsh)
and Windows (Windows Terminal, PowerShell profiles). Its user-facing behaviour, safety model and
sandboxed testing setup are in `binary/apps/term-dashboard/README.md`.

## Repository layout

| Path                                               | Owns                                                                 |
| -------------------------------------------------- | -------------------------------------------------------------------- |
| `binary/`                                          | Nx workspace (bun). All code, tests and Nx commands live here        |
| `linux/`                                           | `install-toolchains.sh`, the legacy bash installer kept as reference |
| `website/`                                         | Docs site (Astro + Starlight, bun); see "Docs site"                  |
| `.github/workflows/`                               | `ci.yml` (checks and npm release) and `docs.yml` (Cloudflare Pages)  |
| `AGENTS.md`, `CLAUDE.md`                           | Agent guide (this file) and the Claude Code import of it             |
| `.claude/`, `.agents/`, `.codex/`, `opencode.json` | Agent configuration and skills; see "Skills and agent configuration" |

Inside `binary/`. Code paths in the rest of this guide are relative to
`binary/`; agent-config paths (starting with `.claude`, `.agents`, `.codex`
or `opencode.json`) are relative to the repository root.

| Path                      | Owns                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `apps/dev-toolchain`    | CLI (commander + `@inquirer/prompts` + chalk), bundled by esbuild into one ESM file |
| `apps/term-dashboard`     | `td`: commander CLI and Hono server on 127.0.0.1, bundled by esbuild; e2e in `e2e/` |
| `apps/term-dashboard-web` | td's dashboard (Vite + React + Tailwind, xterm.js, Monaco), copied into td's `web/` |
| `libs/core`               | `@dev-toolchain/core`: Runner, context resolution, logger, shell snippet builders |
| `libs/toolchains`         | `@dev-toolchain/toolchains`: catalog, option parsing, selection, installers       |
| `libs/term-config`        | `@dev-toolchain/term-config`: td API contract, Ghostty/gschema/shell-block codecs |

`linux/install-toolchains.sh` (outside the workspace) is the legacy bash
installer, kept as the reference. Do not delete it.

The libs are bundled into the apps and never published on their own.

## Commands

Run from `binary/` (Nx 24.0.5, bun 1.4.4). Nx commands do not work from the
repository root, which is not an Nx workspace:

```sh
bun install                               # CI: bun install --frozen-lockfile
bun run lint && bun run test && bun run build
bun --bun nx test toolchains              # one project
bun run e2e                               # builds, then runs the bundles (apps/*/e2e)
bun run format:check                      # prettier; fix with bun run format
bun run dev -- --all --defaults -y --dry-run
bun run dev:td                            # td server from source + Vite dev server
bun run link:td                           # build td and `bun link` it; bun run unlink:td removes it
bun --bun nx test term-config             # td's shared contract and codecs
```

Bun is the package manager (`bun.lock`; `npm` is not used for development)
and the runtime: the scripts run `bun --bun nx ...`, so Nx, vitest and eslint
run on Bun, and `bun run dev` runs `apps/dev-toolchain/src/main.ts` directly
from TypeScript. The published bundle still targets Node 22.13 or newer. The
e2e target runs the bundle with the current runtime (Bun under `bun run e2e`);
the CI `node-compat` job runs it on Node 22.13 and 24. Do not add
`trustedDependencies`: the one blocked install script (`@parcel/watcher`) is a
build-from-source fallback that is not needed.

The `dev` line prints every root/user script a full install would run and
changes nothing. The publishable package is the build output folder
`dist/apps/dev-toolchain/` (`main.js`, `package.json`, `README.md`, `LICENSE`).
td builds in two steps: `term-dashboard:bundle` (esbuild) and
`term-dashboard:build`, which copies `dist/apps/term-dashboard-web` into
`dist/apps/term-dashboard/web/` (Nx asset copying skips gitignored `dist`
paths).

## Architecture

- **Platform** (`libs/core/src/platform.ts`): `detectPlatform` returns the
  OS (`linux`, `macos`, `windows`), the CPU (`amd64`, `arm64`) and the
  package manager (apt/dnf/pacman from `/etc/os-release`, `brew`, `winget`).
- **Runner** (`libs/core/src/runner.ts`, `windows-runner.ts`): every side
  effect is a script passed to `asRoot(script, label)` or
  `asUser(script, label)`. `PosixRunner` runs bash: as a normal user, root
  steps go through `sudo` (one prompt, refreshed in the background); as root,
  user steps go through `runuser` (Linux) or `sudo -u` (macOS) with
  `HOME`/`USER`/`LOGNAME` set, and macOS user scripts load Homebrew's
  shellenv. `WindowsRunner` runs PowerShell 5.1 with `-EncodedCommand` inside
  the prelude from `libs/core/src/powershell.ts` (stop on errors,
  `Invoke-Native` for native exit codes, `Update-SessionPath`); root steps run
  only when the CLI is elevated. `DryRunRunner` prints `[root]`/`[user]`
  blocks; `RecordingRunner` records calls for tests and can fail chosen labels.
- **Context** (`libs/core/src/context.ts`): `resolveContext` decides
  `isRoot` (root, or an elevated token on Windows), target user and home
  (`--user`, `SUDO_USER`, `getent passwd` on Linux, `dscacheutil` on macOS,
  the current account on Windows, which refuses an elevated terminal of
  another signed-in user).
- **Snippet builders** (`libs/core/src/`): `shell.ts` (`shQuote`,
  `aptInstall`, `addRcBlock`, `writeProfile`, the `devtools-profile-hook`
  marker), `packages.ts` (`pkgInstall` for apt, dnf, pacman, brew, winget),
  `env.ts` (macOS login-profile blocks; Windows `addUserPath`, which keeps
  `%VAR%` entries unexpanded, and `setUserEnv`), `powershell.ts`
  (`psQuote`, the prelude, `powershellSyntaxErrors` for tests). They are pure
  and return script text. Linux markers are byte-identical to
  `install-toolchains.sh` so machines it configured are recognised.
- **Catalog** (`libs/toolchains/src/catalog.ts`): the ordered toolchain list
  (install order = bash script order). Each toolchain is OS-independent
  metadata in `toolchains/<id>.ts` (`ToolchainSpec`: options, requires,
  addonImplies) plus one `Installer` per OS in `installers/{linux,macos,windows}/<id>.ts`
  (`install`, `isPresent`, `needsAdmin`), registered in each folder's
  `index.ts` and combined by `defineToolchain`. A toolchain's `platforms`
  are the OSes with an installer; options and choices can narrow them with
  their own `platforms`. `platformCatalog(os)` is the view the CLI works on.
  Contracts: `libs/toolchains/src/types.ts`.
- **Options and selection**: `libs/toolchains/src/options.ts` parses
  `--opt id.key=value`, reads choices (`choiceString`, `choiceList`,
  `choiceBool`) and resolves per-OS options (`optionsFor`, `defaultsFor`);
  `libs/toolchains/src/selection.ts` (`resolveSelection`) adds `requires`
  and `addonImplies` dependencies.
- **InstallContext** (`libs/toolchains/src/install-context.ts`): runner,
  platform, logger, fs probes, injectable `fetch`, and `warn()`, which
  collects warnings for the end-of-run summary.
- **Shared helpers**: `libs/toolchains/src/installers/shared.ts` (`tryAddon`
  turns an add-on failure into a warning; `requirePackageManager` fails early),
  `installers/linux/packages.ts` (per-manager package lists, `prepareLinux`),
  `installers/macos/brew.ts` (Command Line Tools check, Homebrew bootstrap),
  `installers/windows/ps.ts` (hash-verified zip installs, Temurin) and
  `installers/windows/system.ts`. GitHub release downloads with sha256
  verification on every OS: `libs/toolchains/src/github-release.ts`.
- **CLI flow** (`apps/dev-toolchain/src/cli/`): `program.ts` (commander;
  detects the platform once), `options.ts` (flags to run config, validated
  against the platform), `prompts.ts`, `install.ts` (review, Windows
  elevation check) and `execute.ts` (system preparation per OS, per-toolchain
  isolation, summary). `main.ts` picks the runner per OS.

td (paths under `apps/term-dashboard/src/`):

- **CommandRunner + ActivityBus** (`exec/`): `ProcessCommandRunner` spawns
  argv arrays (`shell: false`) and publishes `started`/`output`/`exited` events
  to the `ActivityBus`, which keeps a byte-capped history; `GET /api/activity`
  streams it as SSE. `RecordingCommandRunner` answers from a responder in
  tests.
- **Platform** (`system/platform.ts`, `system/environment.ts`,
  `system/identity.ts`): the OS, the per-OS folders (XDG on Linux and
  macOS, `%APPDATA%`/`%LOCALAPPDATA%` and Documents on Windows) and td's
  own identity (uid, or the Windows SID).
- **FileStore** (`files/file-store.ts`): resolves allowlisted file ids
  against the platform's folders and writes through one pipeline under a
  per-file in-process lock (`system/keyed-mutex.ts`): mtime check (409),
  refusal of non-UTF-8 files (422), temp file with the target's mode, syntax
  check through CommandRunner (422 on failure; `sh -n` for `.profile`, the
  PowerShell parser for profiles),
  timestamped 0600 backup, atomic rename (retried on Windows, where an open
  file blocks it: `system/atomic-rename.ts`). `writeMany` does this for several
  files as one save and puts earlier files back if a later one fails.
- **Services** (`server/services.ts`, registered per platform): Ghostty
  (`ghostty/`, Linux and macOS), gsettings (`gsettings/`, Linux only, never
  the `dconf` CLI), Windows Terminal (`windows-terminal/`, a JSONC codec in
  `libs/term-config/src/windows-terminal/` that keeps comments), shells
  (`shell/`: bash/zsh, and PowerShell profiles on Windows; managed blocks from
  `libs/term-config`), settings and backups, wired into Hono routes in
  `server/routes/`. `server/guard.ts` enforces the Host/Origin allowlist and
  the session tokens; `server/session.ts` swaps each launch code for a new
  token; `server/listen.ts` admits a connection only when the socket row
  whose local end is the client and whose remote end is td is owned by td's
  user (`server/peer-owner/`: `/proc/net/tcp` on Linux, `lsof` on macOS,
  `Get-NetTCPConnection` and the owner SID on Windows, about 2 s per new
  connection there). gsettings
  changes are serialised per terminal kind.
- **PTY** (`pty/`) over `/ws/pty`: on Linux `setpriv --pdeathsig HUP --
  script -qfec ... /dev/null`, resized with `stty -F` (rate-limited); on
  macOS BSD `script`, resized with `stty -f`, process tree from `ps`; on
  Windows a pipe-backed `powershell.exe` (`pty/pipe-session.ts`: no resize,
  no raw mode, Ctrl+C kills the running command's tree). Output reading
  pauses while the WebSocket is backed up (`pty/output-flow.ts`); closing
  the tab or any td exit signal kills the shell's whole session, and
  `pty/orphan-sweep.ts` cleans up shells left by a crash at the next start.
- **Web** (`apps/term-dashboard-web/src/`): pages under `features/`, API
  types from `@dev-toolchain/term-config`.

## Adding a toolchain

1. Create `libs/toolchains/src/toolchains/<id>.ts` exporting a
   `ToolchainSpec` (id, label, OS-neutral description, options). Mark options
   or choices that some OSes lack with `platforms`.
2. Add one installer per supported OS in
   `libs/toolchains/src/installers/{linux,macos,windows}/<id>.ts` and register
   it in that folder's `index.ts`; use `go.ts` in each folder as the pattern.
   Skip an OS that has no sensible equivalent (as `jenv` does on Windows).
   On Windows, declare `needsAdmin` when a choice uses a root step.
3. Register the metadata in `libs/toolchains/src/catalog.ts` at its install
   position.
4. Add specs next to each installer: drive `install` with a `RecordingRunner`
   and `createInstallContext` (platform fixtures in
   `libs/toolchains/src/testing/platforms.ts`), assert the recorded calls, and
   check every script: `bash -n` for Linux and macOS (macOS scripts must also
   stay bash 3.2 and BSD compatible), `powershellSyntaxErrors` for Windows.
   The per-OS sweeps (`installers/linux/distros.spec.ts`,
   `installers/macos/macos.spec.ts`, `installers/windows/windows.spec.ts`)
   snapshot every installer with all add-ons.
5. Keep add-ons to at most 3 choices in a `multi` option with key `addons`
   (`libs/toolchains/src/catalog.spec.ts` enforces it, along with the
   per-platform option and `needsAdmin` checks), and wrap each add-on in
   `tryAddon`.
6. Add the toolchain row to the table in `apps/dev-toolchain/README.md`.
7. Run `bun run lint && bun run test && bun run build` and the dry-run
   invocation above on your OS.

## Invariants

- All side effects go through `Runner`. Installers never spawn processes or
  write files directly; read-only probes go through `InstallContext`.
- Every interpolated value in a script goes through `shQuote` (bash) or
  `psQuote` (PowerShell).
- Markers (`# >>> name >>>`, `/etc/profile.d/devtools-<name>.sh`,
  `# devtools-profile-hook`) stay byte-identical to `install-toolchains.sh`,
  and the apt output of the Linux installers only changes intentionally.
- Windows installers prefer per-user installs; a root step there means
  `needsAdmin`, and the CLI refuses it outside an elevated terminal.
- At most 3 add-ons per toolchain.
- Zero runtime dependencies in the published manifest
  (`apps/dev-toolchain/package.json`). Third-party packages are
  `devDependencies` of the workspace and are inlined by esbuild.
- Tests never run the CLI against the real system: use `RecordingRunner`, or
  the built bundle with `--dry-run`. Never run the CLI without `--dry-run` on a
  development machine.
- Snapshot files (`__snapshots__/`) change only intentionally. Review the diff
  of a snapshot update as carefully as the code change that caused it.

td:

- Commands td runs go through `CommandRunner` and config files are written
  only through `FileStore`. The only other side effects are td's own state
  (`settings.json`, the instance file), the PTY spawn and opening the
  browser.
- Commands are argv arrays, never shell strings; values reach the PTY shell
  through the environment, not interpolation.
- Clients name files by id, never by path; every route identifier is
  validated.
- The server binds 127.0.0.1 only, needs a session token (never in a URL or
  argv), checks Host and Origin, and refuses to run as root (or elevated on
  Windows). Connections from other local users are refused by the owner of
  the client socket (uid, or SID on Windows) before any request is read; the
  check matches the full connection and fails closed. The launch code is single-use,
  valid 60 s, and only useful to the same user.
- 409 means only "file changed on disk"; other refusals of a valid request
  use 422 (see the status list in `libs/term-config/src/api.ts`).
- Managed-block markers (`# >>> term-dashboard >>>`,
  `# >>> term-dashboard-omz >>>` and their `<<<` ends) never change.
- Tests run td against a temporary `HOME` and XDG folders with
  `GSETTINGS_BACKEND=keyfile` (`src/testing/sandbox.ts`; on Windows also
  `USERPROFILE`, `APPDATA`, `LOCALAPPDATA` and `TD_DOCUMENTS_DIR` for the
  PowerShell profiles) and never touch the real dotfiles, profiles or dconf
  database. Never run td against your real `HOME` from a
  test or script.
- Zero runtime dependencies in `apps/term-dashboard/package.json`, as for
  `dev-toolchain`.

## Release

Releasing is a version bump: change `version` in
`apps/dev-toolchain/package.json` in a pull request and merge it. Merging is
the outward-facing step, so bump only with the maintainer's go-ahead.

On every push to `master` (and on a manual run of CI from `master`), the
`release` job in `.github/workflows/ci.yml` runs after `checks`,
`os-matrix`, `node-compat`, `smoke` and `smoke-desktop` pass. If that
version is not on npm yet, it publishes the tarball those jobs tested
(`npm publish --provenance`), waits until npm serves it, and pushes the
`dev-toolchain@X.Y.Z` tag. A version that is already on npm is skipped, so
re-running is safe.

`dev-toolchain` is a new npm name (it replaces `linux-toolchain`), so every
version counts as "not on npm". Until its first release the package is
`"private": true` and the release job skips it. The first publish is a
maintainer action: remove `private` (and bump the version) in a pull request,
merge it, let the job publish with `NPM_TOKEN`, then configure the npm
trusted publisher and run `npm deprecate linux-toolchain "renamed to
dev-toolchain"`. `probe-packages.yml` (manual) checks every Homebrew and
winget id the installers use; run it before a release.

td (`dev-term-dashboard`) is `"private": true` and is not part of the
release job; CI only builds, tests and packs it. Enabling its release is a
separate, maintainer-approved change (steps in its README's maintainer notes).

Authentication: npm tries trusted publishing (OIDC; repository
`trungthaihieu93-dev/dev-toolkits`, workflow `ci.yml`) first and falls back
to the `NPM_TOKEN` secret, which must be a granular token with write access
and "Bypass 2FA". After a trusted publisher is configured on npmjs.com, delete
`NPM_TOKEN`.

## Docs site (`website/`)

A standalone Astro + Starlight project (bun, its own `bun.lock`), not part of
the Nx workspace. Production: https://linux-toolkits-docs.pages.dev.

```sh
cd website
bun install                               # also run bun install in binary/
bun run dev                               # http://localhost:4321
bun test && bun run check && bun run build
```

- **Generated reference.** `scripts/gen-toolchains.ts` runs the CLI from
  source (`list --json`) and writes `src/content/docs/toolchains/<id>.md`
  and `src/data/toolchains.json`; rendering lives in the pure
  `scripts/render-toolchains.ts` (tested by `bun test`). Both outputs are
  gitignored and regenerated by `predev`/`prebuild`/`precheck`. Never edit
  them: change the catalog in `binary/libs/toolchains` instead. Guides under
  `src/content/docs/*.mdx` and `src/content/docs/{linux,macos,windows}/*.mdx`
  are hand-written and must match
  `--help` and `list --json`; install examples carry `--dry-run`.
- **Theme.** Colour and font tokens live only in `src/styles/theme.css`
  (with its contrast table); components use tokens, never raw hex. Text
  contrast stays at or above 4.5:1 in both modes, focus stays visible, and
  motion respects `prefers-reduced-motion`. `ThemeProvider.astro` makes dark
  the default until the visitor picks a theme; `TerminalHero.astro` is the
  Starlight `Hero` override. Tailwind v4 (via `@astrojs/starlight-tailwind`)
  is for custom components only.
- **Scripts.** They run `bun --bun astro ...`. Do not add a script named
  `astro` (`bun --bun astro` would call it recursively). TypeScript stays on
  `^6` while `@astrojs/check` does not support 7.
- **Links.** `starlight-links-validator` fails the build on broken internal
  links.
- **Deploy.** `.github/workflows/docs.yml` builds on pull requests and `master`
  (paths `website/**`, the CLI app, `binary/libs/**`, `binary/bun.lock`,
  `binary/package.json`, `binary/tsconfig.base.json`), checks out the full
  history for "Last updated" dates,
  deploys a preview per pull request with one updated comment, and deploys
  production from `master` to the Cloudflare Pages project `linux-toolkits-docs`
  (whose production branch is still named `main`; the workflow maps it)
  with the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets. Fork
  pull requests build without deploying.

## Skills and agent configuration

All agent configuration lives at the repository root, so Claude Code, Codex
and opencode pick it up whether they start in the root or in `binary/` (each
one reads `AGENTS.md`/`CLAUDE.md` from the parent folders too). Start the agent
in the repository root so the project config folders below are found.

| Skill / config  | Where                                                                                                                             | Use it for                                                                       |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| superpowers     | Claude Code: plugin `superpowers@claude-plugins-official`; opencode: `plugin` in `opencode.json`; Codex: `/plugins` → superpowers | Process discipline: brainstorming, planning, TDD, debugging, review              |
| Nx              | Claude Code: plugin `nx@nx-claude-plugins`; Codex/opencode: skills in `.agents/skills/` and the `nx-mcp` server                   | Exploring projects and targets, running tasks, generators, Nx docs               |
| shell-scripting | `.claude/skills/shell-scripting` (`.agents/skills/shell-scripting` is a symlink)                                                  | Editing `.sh` files, rc/profile files, `libs/core/src/shell.ts`, install scripts |

Per agent:

- **Claude Code**: `.claude/settings.json` registers the `nrwl/nx-ai-agents-config`
  marketplace, enables `nx@nx-claude-plugins` and
  `superpowers@claude-plugins-official`, and allows the Nx daemon paths in the
  sandbox. The plugin's Nx MCP server starts in the session folder, so its
  workspace tools only see the workspace when the session starts in `binary/`;
  `nx_docs` works from anywhere. Skills: `.claude/skills/`.
- **Codex**: `.codex/config.toml` starts `nx-mcp` with
  `bun run --cwd binary nx mcp .` (workspace path `binary/`) and registers the CI monitor subagent
  (`.codex/agents/ci-monitor-subagent.toml`). Skills: `.agents/skills/`.
- **opencode**: `opencode.json` loads the superpowers plugin and starts
  `nx-mcp` with the same `bun run --cwd binary nx mcp .` command. opencode reads `AGENTS.md` and discovers skills in
  both `.claude/skills/` and `.agents/skills/`.

The Nx files were generated by `bunx nx configure-ai-agents --agents claude codex`
in `binary/` and then moved to the root. Re-running that command writes into
`binary/` again: move any updated files up, merge its guidelines block into the
block below, and delete the copies it creates under `binary/` (`AGENTS.md`,
`CLAUDE.md`, `.claude/`, `.agents/`, `.codex/`). Leave the block's start/end
comments in place.

<!-- nx configuration start-->
<!-- Leave the start & end comments to automatically receive updates. -->

# General Guidelines for working with Nx

- For navigating/exploring the workspace, invoke the `nx-workspace` skill first - it has patterns for querying projects, targets, and dependencies
- When running tasks (for example build, lint, test, e2e, etc.), always prefer running the task through `nx` (i.e. `nx run`, `nx run-many`, `nx affected`) instead of using the underlying tooling directly
- Prefix nx commands with the workspace's package manager (e.g., `pnpm nx build`, `npm exec nx test`) - avoids using globally installed CLI
- You have access to the Nx MCP server and its tools, use them to help the user
- For Nx plugin best practices, check `node_modules/@nx/<plugin>/PLUGIN.md`. Not all plugins have this file - proceed without it if unavailable.
- NEVER guess CLI flags - always check nx_docs or `--help` first when unsure

## Scaffolding & Generators

- For scaffolding tasks (creating apps, libs, project structure, setup), ALWAYS invoke the `nx-generate` skill FIRST before exploring or calling MCP tools

## When to use nx_docs

- USE for: advanced config options, unfamiliar flags, migration guides, plugin configuration, edge cases
- DON'T USE for: basic generator syntax (`nx g @nx/react:app`), standard commands, things you already know
- The `nx-generate` skill handles generator discovery internally - don't call nx_docs just to look up generator syntax

<!-- nx configuration end-->
