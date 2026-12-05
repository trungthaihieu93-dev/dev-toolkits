---
phase: 5
title: "macOS Homebrew installers"
status: completed
priority: P1
effort: "12h"
dependencies: [3]
---

# Phase 5: macOS Homebrew installers

## Goal
Implement all 13 installers for macOS (Intel and Apple Silicon) in `installers/macos/`, using Homebrew and the official install scripts.

## File ownership
Only `binary/libs/toolchains/src/installers/macos/**`. If a `Choice.platforms` change in `toolchains/<id>.ts` is needed, apply it after phases 4–6 merge, in one follow-up commit.

## Prerequisites the installer handles
- Xcode Command Line Tools: check with `xcode-select -p`. If they are missing, run `xcode-select --install` and fail the step with "finish the Command Line Tools install, then rerun".
- Homebrew: if `brew` is missing, install it as the user with the official script (`NONINTERACTIVE=1` only with `-y`). Its prefix is `/opt/homebrew` on arm64 and `/usr/local` on amd64, and it is added to PATH via `writeUserProfileBlock('brew', 'eval "$(<prefix>/bin/brew shellenv)"')`. This lives in `installers/macos/brew.ts` and is exported for phase 7's `prepareSystem`.

## Per-toolchain notes
- nvm-bun and claude: the same `install.sh` scripts, run as the user. nvm and pyenv init goes into `~/.zshrc` and `~/.bashrc` through `addRcBlock`, which must create `~/.zshrc` when it is missing on macOS (a change to the builder, behind a `create` flag that only macOS passes).
- go, jenv, pyenv: brew formulae. Profile lines go in `writeUserProfileBlock`.
- java: `openjdk@17|21|25` formulae, symlinked into `/Library/Java/JavaVirtualMachines` (this needs sudo, so it is an `asRoot` step), or Temurin casks. Decide after probing (`brew info openjdk@25`). Maven and Gradle come from brew.
- docker: `brew install --cask docker`. The Engine-only add-ons are hidden (`Choice.platforms`), and the user is told to start Docker Desktop once.
- flutter and android: same flow as Linux, with the mac cmdline-tools zip and `ANDROID_HOME=$HOME/Library/Android/sdk`.
- cpp: CLT + `brew install llvm cmake ninja ccache`, plus the add-ons (cppcheck via brew, conan via uv, vcpkg).

## Steps
1. Probe every formula and cask (`brew info --json=v2 <name>`) on a macOS runner (`workflow_dispatch` probe job in phase 9, or a local Mac). Record the results in `reports/macos-package-probe.md`.
2. Implement `brew.ts` and the 13 installers, plus their registry `index.ts`.
3. Write specs per installer with a `RecordingRunner` and the platform `{ os: 'macos', pm: 'brew' }`. Assert the user/root side (no brew as root) and `bash -n`, and take snapshots.

## Verification
- `cd binary && bun --bun nx test toolchains`.
- The macOS CI smoke test (phase 9) installs `go python` for real.

## Risks
- Homebrew on arm64 vs Intel prefixes. The `brew --prefix` lookup happens at run time inside the script, never hard-coded.
- The first-run Homebrew install prompts for the sudo password itself. That is acceptable, because stdio is inherited.

## Red-team amendments
These amendments come from `reports/red-team-review.md`. Where they conflict with the text above, they win.

- **bash 3.2 and BSD tools.** `/bin/bash` is 3.2 on macOS. macOS scripts must avoid `mapfile` (used in `android.ts:85`), `declare -A`, `${x,,}`, `sha256sum` and GNU-only `sed -i`/`sort -V`. Add a spec helper that rejects these tokens in every macOS script, in addition to `bash -n`.
- **Homebrew bootstrap.** The official installer needs the user's sudo and an interactive TTY unless `NONINTERACTIVE=1` is set. Run it as the user, never as root, with stdio inherited. In non-TTY runs, fail with the manual command.
- **brew on PATH within the run.** The macOS `userScript` prelude adds `for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)" && break; done`, so steps after the bootstrap find brew. The prefix is never computed before brew exists.
- **Profile files.** Write to `~/.zprofile` (created if it is missing). For bash, append to `~/.bash_profile` only if it already exists, otherwise to `~/.profile`. Never create `~/.bash_profile`, because that stops bash reading `~/.profile`.

## Implementation notes
- Done by a delegated agent in an isolated worktree and merged (`3987be2`). Its probe of the Homebrew API is in `reports/macos-package-probe.md`.
- Choices that differ from the plan text: Java uses the `openjdk@N` formulae (they install as the user, with one root step that links them into /Library/Java/JavaVirtualMachines) rather than the Temurin casks (`.pkg` installers that call sudo). The Docker cask is now `docker-desktop`. Flutter goes to `~/development/flutter` and the Android SDK to `~/Library/Android/sdk` (user-owned, no root). valgrind is dropped on macOS (not supported), and gdb is installed on Intel only.
- `PosixRunner` prepends Homebrew's shellenv to macOS user scripts; `addRcBlock(..., { create: true })` creates missing rc files (macOS only). Linux output stays byte-identical.
- Not yet run on a Mac: the formula and cask names, the JDK paths and `/usr/libexec/java_home -v 17+` are confirmed only by the phase 9 macOS smoke and probe jobs.
