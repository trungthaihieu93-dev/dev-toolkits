---
phase: 7
title: "CLI integration"
status: completed
priority: P1
effort: "8h"
dependencies: [4, 5, 6]
---

# Phase 7: CLI integration

## Goal
Wire the platform model into `dev-toolchain`, so that it detects the OS and package manager, filters the catalog, pre-checks elevation, prepares the system per platform and reports clearly. It must work under `npx` and `bunx` on all three OSes.

## Files
- Modify: `binary/apps/dev-toolchain/src/main.ts`: `detectPlatform()`, then pick the runner by OS (`PosixRunner` or `WindowsRunner`), `DryRunRunner` for `--dry-run`. Remove the `ProcessRunner` alias.
- Modify: `cli/install.ts`: replace `InstallDeps.platform: NodeJS.Platform`, `hasApt` and `hasCurl` with `platform: Platform` and `hasCommand`. Linux without a supported package manager keeps today's "curl only" path (warn, then continue).
- Modify: `cli/execute.ts`: `prepareSystem(runner, platform)` delegates to `basePackages(pm)` (Linux: phase 4), `ensureBrew` (macOS: phase 5) and the winget/git checks (Windows: phase 6). `RELOGIN_NOTE` is per OS (Windows: "open a new terminal"; macOS: "open a new terminal"; Linux: unchanged, including the docker group).
- Modify: `cli/prompts.ts`, `cli/options.ts`, `cli/list.ts`: only show toolchains and choices for the current platform. An explicit `--only jenv` on Windows is a usage error (exit 2): "jenv is not available on windows". `list` shows the platforms column, and `list --json` adds `platforms` to toolchains and choices (a documented, additive public-contract change).
- Modify: `cli/program.ts`: help text examples, the Windows note about elevated terminals, and `--user` documented as Linux/macOS only.
- Add an elevation pre-check: after the review and before any step, if the plan contains root steps and the run isn't elevated on Windows, print the toolchains that need admin and exit 2 before installing anything. The CLI uses the `Toolchain.needsAdmin` contract from phase 3. The per-installer values are registered by phase 6 next to each Windows installer, in `installers/windows/index.ts`.
- Modify: `binary/apps/dev-toolchain/package.json`: remove `"os": ["linux"]` (or list linux, darwin, win32) and update the description.
- Modify: e2e (`binary/apps/dev-toolchain/e2e/`): run the bundle with `--dry-run --all --defaults -y` on the host OS. Unit tests inject each platform to cover all of them on any host.

## Steps
1. Update the deps contract and `main.ts` wiring. Tests inject `Platform` fixtures for apt, dnf, pacman, brew and winget.
2. Add catalog filtering and the usage errors, with tests for each platform.
3. Add the elevation pre-check, with tests: Windows not elevated with docker gives exit 2 and no steps recorded; elevated runs.
4. Add `list --json` `platforms`, update its schema test, and update the website renderer types (phase 10 consumes it).
5. Add the per-platform `prepareSystem`, with tests.

## Verification
- `cd binary && bun --bun nx test dev-toolchain && bun --bun nx e2e dev-toolchain-e2e` (use the real project name from `nx show projects`).
- `bun run dev -- --all --defaults -y --dry-run` on Windows (this dev machine) prints PowerShell blocks. On Linux, the output equals the phase 3 output.

## Risks
- `npx` on Windows resolves the bin through a `.cmd` shim, so stdin TTY detection should be verified for prompts (`process.stdin.isTTY` under `npx.cmd`).
- Changing `list --json` breaks consumers that do strict schema checks. The change is additive only.

## Red-team amendments
These amendments come from `reports/red-team-review.md`. Where they conflict with the text above, they win.

- **list --json is never filtered.** It always lists every toolchain and choice, with `platforms`, so the docs generator (phase 10) sees the full catalog from any host. Only the interactive menu, text `list` and validation filter by platform.
- **Linux-only specs** (`bash -n`, `/proc`, `getent`) are gated with `describe.runIf(process.platform === 'linux')`, and macOS/Windows-only specs are gated the same way. PowerShell parse checks run wherever `pwsh`/`powershell.exe` exists.

## Implementation notes
- Commands use a platform view of the catalog (`platformCatalog(os)`: toolchains with an installer for the OS, options filtered by `optionsFor`), so prompts, selection and the review needed no per-OS code. `parseRunConfig(..., os)` turns toolchains and options of other platforms into usage errors (exit 2).
- The Windows elevation check runs right after the review: a non-elevated run that contains nvm-bun, cpp or docker exits 2 before any step; a dry run warns and continues.
- `prepareSystem` dispatches per OS (prepareLinux, prepareMacos, prepareWindows). The review line is unchanged, so the Linux dry-run stays byte-identical to master (verified in WSL against a fresh master build).
- Verified on Windows: a full `--all --defaults -y --dry-run` prints PowerShell for all 12 Windows toolchains, and the e2e suite (bundle) passes.
