---
phase: 2
title: "Platform core and runners"
status: completed
priority: P1
effort: "12h"
dependencies: [1]
---

# Phase 2: Platform core and runners

## Goal
Give `@dev-toolchain/core` a platform model, a cross-platform target-user context and one Runner per OS family, while keeping the `Runner` interface (`asRoot`, `asUser`) unchanged.

## Context
- `libs/core/src/context.ts` uses `getuid`, `SUDO_USER` and `getent passwd`, which are Linux-only. `defaultGetuid` throws when there are no uids.
- `libs/core/src/runner.ts`: `ProcessRunner` runs `bash -c`/`bash -lc`, uses `sudo`/`runuser`, and `sanitizeEnv` splits PATH on `:`.
- `libs/core/src/system.ts`: `isLinux`, `hasCommand` (rejects `/` and uses `X_OK`, which means nothing on Windows), `hasApt`, `osRelease`, `arch`.

## Design
- `platform.ts` (new): `type Os = 'linux' | 'macos' | 'windows'`. `type PackageManager = 'apt' | 'dnf' | 'pacman' | 'brew' | 'winget'`. `interface Platform { os; arch: 'amd64' | 'arm64'; pm: PackageManager | undefined; distro?: { id; idLike; versionId; codename } }`. `detectPlatform(deps)` is pure, with injectable `platform`, `osRelease` and `hasCommand`. On Linux the package manager is chosen by `ID`/`ID_LIKE` first (debian/ubuntu → apt, fedora/rhel → dnf, arch → pacman), then by which binary is present.
- `Context` keeps `{ isRoot, user, home }`. `isRoot` means "running elevated" (root, or an elevated Windows token):
  - Linux: unchanged.
  - macOS: there is no `getent`. Use `os.userInfo()`, and for `--user`/`SUDO_USER` use `dscl . -read /Users/<name> NFSHomeDirectory`. Homebrew refuses root, so an elevated run must have a target user.
  - Windows: `user`/`home` come from `os.userInfo()`. `isRoot` comes from an elevation probe (`net session` exit code, or PowerShell `[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators')`). `--user` is rejected on Windows: installs always target the current user.
- Runners (all implement `Runner`; `rootScript`/`userScript` stay for POSIX):
  - `PosixRunner` (the current `ProcessRunner`, renamed with an alias export) for Linux. On macOS it uses the same class, with `sudo -u <user> -H` instead of `runuser` when it runs as root.
  - `WindowsRunner`: `powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command <wrapped>`. The wrapper sets `$ErrorActionPreference='Stop'`, `$ProgressPreference='SilentlyContinue'` and `Set-StrictMode -Version 2`, and turns a native `$LASTEXITCODE` ≠ 0 into a failure. `asUser` runs directly. `asRoot` runs directly when `ctx.isRoot` is true, and otherwise rejects with `StepError` and the message "needs an elevated terminal (Run as administrator)". The CLI checks this before any step runs (phase 7).
  - `DryRunRunner`: unchanged labels `[root]`/`[user]`, plus a header line `# shell: bash|powershell` once per run.
- `sanitizeEnv`: split PATH with `path.delimiter`, and match launcher entries with both `/` and `\` (`node_modules\.bin`, `_npx`). On Windows also handle a case-insensitive `Path` key.
- `hasCommand` on Windows: `PATHEXT` lookup (`.EXE;.CMD;.BAT;.PS1`), with no `X_OK` check.
- `psQuote(value)` (in a new `powershell.ts`): a single-quoted PowerShell literal with `'` doubled. It is the PowerShell counterpart of `shQuote`, and every value interpolated into a PowerShell script goes through it.

## Files
- Create: `binary/libs/core/src/platform.ts`, `platform.spec.ts`, `powershell.ts`, `powershell.spec.ts`, `windows-runner.ts`, `windows-runner.spec.ts`.
- Modify: `context.ts` (+spec): macOS and Windows resolution, with injected `os`, `userInfo`, `dscl` and the elevation probe.
- Modify: `runner.ts` (+spec): the `PosixRunner` rename (keep the `ProcessRunner` export as an alias until phase 7 removes it), the macOS `sudo -u`, and `sanitizeEnv` delimiters.
- Modify: `system.ts` (+spec): `hasCommand` with PATHEXT, and `arch()` accepting `x64`/`arm64` from `process.arch` as well as `machine()` values.
- Modify: `index.ts` exports.

## Steps
1. Write the platform detection and its tests: a table of `os-release` fixtures (ubuntu, debian, linuxmint, fedora, rocky, arch, manjaro, unknown).
2. Add the context resolution for macOS and Windows, with tests that inject every probe. Linux tests stay green unchanged.
3. Add `WindowsRunner` with an injected `spawn`. The tests assert argv and the wrapper text, the elevation refusal, and the exit-code mapping.
4. Add `psQuote`, with tests for quotes, `$`, backticks and newlines, plus a parse check (see below).
5. Add a test helper `assertPowerShellParses(script)`. It runs `pwsh -NoProfile -Command [System.Management.Automation.Language.Parser]::ParseInput(...)`, or `powershell.exe` on Windows, and skips with a visible `it.skip` reason when neither is on PATH. CI guarantees `pwsh` (ubuntu runners ship it).

## Verification
- `cd binary && bun --bun nx test core`.
- `bun --bun nx test toolchains` and `bun --bun nx test dev-toolchain` are still green: there is no behaviour change on Linux.

## Risks
- Windows PowerShell 5.1 and pwsh 7 differ (`&&`, `-Parallel`, UTF-8 defaults). Scripts target 5.1. The parse check runs under pwsh, so phase 6 also runs the generated scripts on the windows-latest runner with `powershell.exe`.
- The elevation probe must not need admin. Use the `WindowsPrincipal` check, not `net session`, if output noise is a problem.

## Red-team amendments
These amendments come from `reports/red-team-review.md`. Where they conflict with the text above, they win.

- **Elevated Windows runs.** In an admin terminal, every user step would run elevated. If the admin account isn't the logged-in user (over-the-shoulder UAC), installs would land in the wrong profile. Rule: when elevated, compare `os.userInfo().username` with the owner of the interactive `explorer.exe` session (CIM `Win32_Process.GetOwner`). If they differ, exit 2 with "run from your own account's elevated terminal". User steps in an elevated run are still listed in the review, marked "runs elevated".
- **PowerShell 5.1 failure semantics.** `$ErrorActionPreference='Stop'` does not stop on a native non-zero exit in 5.1. Installers call native tools only through an `Invoke-Native` helper that the wrapper defines: run, then `if ($LASTEXITCODE -ne 0) { throw }`. Do not redirect native stderr (`2>&1`): in 5.1 this produces ErrorRecords that are fatal under Stop.
- **Script transport.** Pass scripts with `-EncodedCommand` (base64 of UTF-16LE), not `-Command`, so quoting and newlines survive the command line. The dry-run still prints the plain text.
- **Dry-run header.** Print `# shell: powershell` only for Windows runs. Linux dry-run output stays byte-identical, with no header.
- **psQuote.** Also double the typographic single quotes U+2018–U+201B, which PowerShell treats as quote characters, and test with a name like `D’Angelo`.

## Implementation notes
- The PowerShell prelude omits `Set-StrictMode`: remote installer scripts run through `iex` (bun, uv, pyenv-win) are not written for strict mode. The prelude adds `Update-SessionPath` (reload PATH from the registry, keep session entries) and `Set-Location $HOME`, the counterpart of `cd "$HOME"` in `userScript`.
- `powershellSyntaxErrors(script, host)` takes `null` for "no host"; it lives in `libs/core/src/powershell.ts` and is exported for the installer specs.
- Verified live on Windows 11 (PowerShell 5.1): `resolveContext()` probes elevation in about 0.9 s, a user step runs, and a root step is refused with the elevation message.
