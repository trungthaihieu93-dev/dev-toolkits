---
phase: 3
title: "Package managers and toolchain contract"
status: completed
priority: P1
effort: "12h"
dependencies: [2]
---

# Phase 3: Package managers and toolchain contract

## Goal
Split each toolchain into shared metadata plus one installer per OS, add per-platform support to toolchains and add-ons, and add snippet builders for every package manager and for persisting environment changes. Linux/apt behaviour stays unchanged.

## Design
**Layout.** Each OS folder is owned by exactly one later phase, so phases 4, 5 and 6 can run in parallel:
```text
binary/libs/toolchains/src/
  toolchains/<id>.ts              metadata: id, label, description, options, requires, addonImplies, isPresent
  installers/linux/<id>.ts        today's install() bodies (moved unchanged), owned by phase 4
  installers/linux/index.ts       Record<id, Installer>
  installers/macos/<id>.ts        phase 5;  installers/macos/index.ts
  installers/windows/<id>.ts      phase 6;  installers/windows/index.ts
  catalog.ts                      composes metadata + installer registries
```
**Contract** (`types.ts`):
- `type Installer = (ic: InstallContext, choices: Choices) => Promise<void>`.
- `Toolchain` loses `install` and gains `installers: Partial<Record<Os, Installer>>` and a derived `platforms: Os[]` (computed in `catalog.ts` from the registries, never written by hand).
- `Choice.platforms?: Os[]`. When it is absent, the choice is available on every platform of its toolchain. Option defaults are resolved per platform: unavailable defaults are dropped, and `min` is enforced after filtering.
- `Toolchain.needsAdmin?: Partial<Record<Os, (choices: Choices) => boolean>>`: whether a run needs elevation, declared up front so the CLI can refuse before any step runs (used by phase 7, with values filled in by phase 6).
- `InstallContext.platform: Platform` (from phase 2). `Probes` gains `platform` too, so `isPresent` can branch.

**Snippet builders** (`libs/core`):
- `packages.ts`: `pkgInstall(pm, pkgs)`, which returns the script plus the runner side (`root` or `user`):
  - `apt`: the existing `aptInstall` (unchanged text).
  - `dnf`: `dnf install -y <pkgs>`, with the same bulk-then-per-package fallback.
  - `pacman`: `pacman -S --needed --noconfirm <pkgs>`, with the same fallback.
  - `brew`: `brew install <formulae>` and `brew install --cask <casks>`, run as the user (Homebrew refuses root).
  - `winget`: one `winget install --id <id> -e --scope user --silent --accept-source-agreements --accept-package-agreements --disable-interactivity` per package. "Already installed" exit codes count as success. `scope: 'machine'` is allowed per package, and makes that step `root`.
- Logical package map: installers name packages per manager explicitly (for example `{ apt: ['openjdk-21-jdk'], dnf: ['java-21-openjdk-devel'], pacman: ['jdk21-openjdk'] }`) through a small `pkgFor(pm, map)` helper that throws `unsupported on <pm>`. There is no global translation table: each installer owns its names.
- `env.ts`, for persisting PATH and variables:
  - Linux: `writeProfile` (unchanged markers, `/etc/profile.d/devtools-<name>.sh`).
  - macOS: `writeUserProfileBlock(name, body)` adds a `# >>> devtools-<name> >>>` block to `~/.zprofile` and `~/.bash_profile`. It creates `~/.zprofile` if it is missing, because zsh is the default shell. It runs as the user.
  - Windows: `addUserPath(dir)` and `setUserEnv(name, value)` use idempotent `[Environment]::SetEnvironmentVariable(…, 'User')` and also update `$env:Path` for the rest of the run.
- `requireApt` becomes `requirePackageManager(ic, who, allowed: PackageManager[])`.
- `github-release.ts`: `installGithubBinary` gains a Windows variant (zip + `.exe` into `%LOCALAPPDATA%\Programs\dev-toolchain\bin`, `Get-FileHash -Algorithm SHA256`, and `addUserPath`) and a macOS variant (`darwin` assets into `/usr/local/bin` as root, or `~/.local/bin` as the user when there is no sudo). sha256 is always verified.

## Support matrix (authority)
| id | Linux (apt / dnf / pacman) | macOS | Windows |
|---|---|---|---|
| nvm-bun | nvm + bun (all three) | nvm + bun (install scripts) | nvm-windows (winget `CoreyButler.NVMforWindows`) + bun (`install.ps1`) |
| bun-tools | `bun add -g` | same | same |
| go | go.dev tarball | `brew install go` | winget `GoLang.Go` |
| rust | rustup | rustup (needs Xcode CLT) | winget `Rustlang.Rustup`, plus a warning if the MSVC build tools are missing |
| python | distro packages + pipx + uv | brew `python`, `pipx`, uv | winget `Python.Python.3.13` + uv (`install.ps1`); pipx via `py -m pip --user` |
| pyenv | pyenv.run + build deps | brew `pyenv` + build deps | pyenv-win (`install-pyenv-win.ps1`) |
| java | distro JDK packages | brew `openjdk@N` (keg-only, symlinked) or Temurin casks | winget `EclipseAdoptium.Temurin.N.JDK` |
| jenv | jenv | brew `jenv` | not supported |
| flutter | git clone + deps | git clone (brew deps) | git clone into `%USERPROFILE%\flutter` |
| android | cmdline-tools zip | cmdline-tools mac zip | cmdline-tools win zip |
| cpp | distro packages | Xcode CLT + brew llvm/cmake/ninja/ccache | winget LLVM, CMake, Ninja + a VS Build Tools check |
| docker | Docker Engine (apt repo, Fedora repo, Arch `docker`) | Docker Desktop cask | winget `Docker.DockerDesktop` (machine scope, needs WSL2) |
| claude | `install.sh` | `install.sh` | `install.ps1` |

Package ids marked by name above are `[UNVERIFIED]`. Phases 5 and 6 probe each one (`brew info`, `winget show --id`) before using it. Add-ons that differ per OS get `Choice.platforms` (for example, Docker add-ons that only make sense for Engine are Linux-only). Each toolchain still has at most 3 add-ons.

## Files
- Modify: `binary/libs/toolchains/src/types.ts`, `catalog.ts`, `selection.ts`, `options.ts`, `install-context.ts`, `github-release.ts`, `toolchains/shared.ts`, and every `toolchains/<id>.ts` (keep the metadata, move `install` out).
- Create: `binary/libs/toolchains/src/installers/linux/<id>.ts` × 13 and its `index.ts`, plus empty `installers/macos/index.ts` and `installers/windows/index.ts` (empty records, so `platforms` is `['linux']` until phases 5 and 6).
- Create: `binary/libs/core/src/packages.ts`, `env.ts` (+specs).
- Move: `<id>.spec.ts` → `installers/linux/<id>.spec.ts`, keeping `__snapshots__` content identical.
- Modify: `catalog.spec.ts` with these invariants: every toolchain has at least one installer, `platforms` matches the registries, there are ≤3 add-ons, and `Choice.platforms` ⊆ the toolchain's `platforms`.

## Steps
1. Write the contract types and catalog composition. Move every `install` body verbatim into `installers/linux/`.
2. Move the specs and confirm that the snapshots are byte-identical (`git diff --stat` shows only renames).
3. Add `packages.ts` and `env.ts`, with tests and `bash -n` / PowerShell parse checks.
4. Add platform filtering for choices in `options.ts` (`resolveChoices` and defaults) and `selection.ts` (`requires` across platforms: a toolchain that requires an id unsupported on the platform is itself unsupported there, and the catalog test asserts this).
5. Add the Windows and macOS variants to `github-release.ts`, with tests.

## Verification
- `cd binary && bun --bun nx test toolchains core`. The snapshots are unchanged.
- `bun run dev -- --all --defaults -y --dry-run` on Linux is byte-identical to phase 1's output.

## Risks
- The move hides behaviour edits. Move first in its own commit, then refactor.
- Per-platform defaults can leave a `multi` option with `min: 1` and no choices. The catalog test covers that.

## Red-team amendments
These amendments come from `reports/red-team-review.md`. Where they conflict with the text above, they win.

- **Ownership of per-OS metadata.** `Installer` becomes `{ install; isPresent?; needsAdmin? }`, registered in `installers/<os>/index.ts`, so per-OS presence and elevation have one owner each (phases 4, 5, 6). Phase 3 fills in every `Choice.platforms` from the matrix up front, so the parallel phases never edit `toolchains/<id>.ts`. Java presence on macOS (`/usr/libexec/java_home`) and Windows (registry/`JAVA_HOME`) moves into those installers.
- **needsAdmin can't drift.** A catalog test runs each Windows installer with a `RecordingRunner` for every add-on combination and asserts "has root calls" ⇔ `needsAdmin(choices)`.
- **addUserPath.** Read the raw user Path with `[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment').GetValue('Path', $null, 'DoNotExpandEnvironmentNames')` and write it back as `REG_EXPAND_SZ`. Never use `SetEnvironmentVariable` for Path, because it rewrites `%VAR%` entries as fixed paths. Broadcast `WM_SETTINGCHANGE` through a setx-equivalent call (`SetEnvironmentVariable` on a dummy variable, or P/Invoke `SendMessageTimeout`).
- **github-release on macOS.** Use `shasum -a 256` (always present) instead of `sha256sum`.

## Implementation notes
- The split was scripted: each `toolchains/<id>.ts` was moved with `git mv` to `installers/linux/<id>.ts` and keeps everything except the metadata, which now lives in a new `toolchains/<id>.ts` (`ToolchainSpec`). The snapshots moved unchanged (0 changed lines), and the Linux dry-run stayed byte-identical.
- `Toolchain` (built by `defineToolchain` in `define-toolchain.ts`) keeps `install`/`isPresent` as dispatchers to the installer of the target OS, and adds `installers`, `platforms` and `needsAdmin(os, choices)`. The CLI still calls `toolchain.install(ic, choices)`.
- Options can also carry `platforms` (needed for the Linux-only docker `group` confirm), not only choices. Annotated from the matrix: java `jenv` add-on, cpp `gcc` and `make`, pyenv `pyenv-virtualenv` (Linux and macOS), docker `group` (Linux).
- `InstallDeps.detectPlatform()` replaces `InstallDeps.platform`; the CLI still refuses non-Linux until phase 7.
- The macOS checksum check uses `shasum -a 256 -c -s` (`--status`); `-s` exists on every macOS shasum, so it does not depend on `--quiet`.
- Verified live on Windows: `addUserPath` against a throwaway HKCU key keeps `%USERPROFILE%` entries unexpanded as `REG_EXPAND_SZ`, and `installGithubBinaryWindows` installs a verified zip and refuses a checksum mismatch (downloads stubbed with local files).
