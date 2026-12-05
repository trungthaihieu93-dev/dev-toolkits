---
phase: 6
title: "Windows winget installers"
status: completed
priority: P1
effort: "18h"
dependencies: [3]
---

# Phase 6: Windows winget installers

## Goal
Implement 12 installers (all except `jenv`) as PowerShell 5.1-compatible scripts in `installers/windows/`, using winget in user scope where possible.

## File ownership
Only `binary/libs/toolchains/src/installers/windows/**`. The `Choice.platforms` rule is the same as in phase 5.

## Rules for every script
- Every interpolated value goes through `psQuote`. There are no bash-isms.
- User scope by default. Steps that need machine scope (Docker Desktop, VS Build Tools) go through `ic.runner.asRoot`, so a non-elevated run fails early (phase 7 pre-checks this).
- After a winget install, refresh `$env:Path` from the Machine and User registry values, so later steps in the same run see the new tools.
- Persist PATH and variables only through `addUserPath`/`setUserEnv` (phase 3).

## Prerequisites the installer handles
- winget: check `Get-Command winget`. If it is missing, fail with "install App Installer from the Microsoft Store". The CLI does not bootstrap winget itself.
- git: winget `Git.Git` as a base package (needed for flutter, vcpkg and nvm-windows usage).

## Per-toolchain notes
- nvm-bun: `CoreyButler.NVMforWindows`, then `nvm install lts` and `nvm use lts`. nvm-windows symlinks into Program Files, so `nvm use` needs elevation; this is the one root step, with a warning if the run isn't elevated. Bun comes from `irm bun.sh/install.ps1 | iex`.
- python: winget `Python.Python.3.13` (user scope), uv via `install.ps1`, pipx via `py -m pip install --user pipx`.
- pyenv: the pyenv-win PowerShell installer.
- java: Temurin JDK ids per version, Maven (winget `Apache.Maven` if it exists, otherwise the zip into `%LOCALAPPDATA%\Programs`), and Gradle from the zip (the cross-platform code path). JAVA_HOME is set via `setUserEnv`.
- go, rust, cpp, docker, android, flutter, claude: as in the phase 3 matrix. Rust warns when `link.exe` (MSVC) is missing and points to the cpp toolchain or VS Build Tools.
- jenv: no Windows installer is registered, so `platforms` excludes Windows automatically.

## Steps
1. Probe every winget id on windows-latest (`winget show --id <id> -e`). Record the results in `reports/windows-package-probe.md`.
2. Implement a `winget.ts` helper (install, the already-installed exit codes, the PATH refresh snippet) and the 12 installers.
3. Write a spec per installer with a `RecordingRunner` and the platform `{ os: 'windows', pm: 'winget' }`. Every script passes `assertPowerShellParses`, and snapshots are taken.
4. Run each generated script once with `powershell.exe` on the windows-latest runner, in dry-run mode, to catch 5.1 incompatibilities (phase 9 job).

## Verification
- `cd binary && bun --bun nx test toolchains` (the parse checks run under pwsh on Linux).
- The Windows CI smoke test (phase 9) installs `go python` for real in user scope.

## Risks
- winget's exit codes for "already installed" and "no upgrade" vary by version. Treat the documented codes as success, and log anything else.
- The windows-latest runner may lack winget, or may have an old version `[UNVERIFIED]`. If so, the smoke job bootstraps it, or falls back to `Microsoft.WinGet.Client`.
- Execution policy: scripts run via `-ExecutionPolicy Bypass` on the process only, and the machine policy never changes.

## Red-team amendments
These amendments come from `reports/red-team-review.md`. Where they conflict with the text above, they win.

- **winget scope.** The probe records each package's installer scopes (`winget show --id X --scope user`). Packages that only have machine-wide installers are declared `scope: 'machine'`, which makes `needsAdmin` true for that choice. There is no fallback from user to machine scope at run time.
- **nvm-windows.** `nvm use` needs admin, so `needsAdmin` is true for `nvm-bun` on Windows. There is no warn-and-continue path: a non-elevated run is refused before it starts, like every other admin step.
- **Remote installer scripts** (`bun` `install.ps1`, uv, pyenv-win, claude) always run through `asUser`. In an elevated run they still execute elevated, and the review says so (see the phase 2 amendment).

## Implementation notes
- The probe (`reports/windows-package-probe.md`) showed that the winget packages for Go, Temurin, CMake, meson, Cppcheck, Docker Desktop and VS Build Tools are machine-wide only. Following the "prefer user scope" decision, Go (go.dev zip), Java (Adoptium API zip), Maven (Maven Central), Gradle and rustup (rustup-init.exe) are downloaded, hash-verified and unpacked per user under `%LOCALAPPDATA%\Programs` instead. Only nvm-bun (`nvm use`), cpp and docker need an elevated terminal.
- Flutter goes to `%SystemDrive%\src\flutter`, because user profile paths often contain spaces, which Flutter does not support. The Android SDK goes to `%LOCALAPPDATA%\Android\Sdk` (Android Studio's default) with its own Temurin 17.
- Two bugs were found by the real-PowerShell tests and fixed: `Invoke-Native` now takes raw `$args` (its declared `-Command` parameter swallowed `tar -C`), and the pyenv add-ons option is limited to Linux and macOS (pyenv-win has no plugins).
- Every Windows script is parsed by Windows PowerShell 5.1 in the specs; `installZip` and `installGithubBinaryWindows` run for real with downloads stubbed. Real winget installs remain for the phase 9 windows-latest smoke job.
