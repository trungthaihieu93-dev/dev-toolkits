# Red-team review: cross-platform dev-toolchain plan

Date: 2026-12-05. Scope: `plan.md` and phases 01-10, checked against the source in `ubuntu/` (pre-move paths below).
Fixed user decisions (PowerShell+winget, admin terminal, rename, layout, matrix, dnf/pacman, td cross-platform, CI matrix, docs) were not reopened. These findings are about how the plan carries them out.

Ordered by severity. Paths are relative to `ubuntu/` unless they say otherwise.

---

## 1. BLOCKER (phase 8): the macOS/Windows peer-owner design can let other users' connections in

**Evidence**
- Today `findPeerUid` (`apps/term-dashboard/src/server/peer-uid.ts:103-112`) matches the full 4-tuple: the row whose *local* end is the client and whose *remote* end is td's server socket.
- Phase 8 queries `lsof -nP -iTCP@127.0.0.1:<port> -F pu`. lsof `-i` selects files where *any* address matches, local or foreign. td's own accepted socket has foreign address `127.0.0.1:<clientport>`, so it always appears, owned by td's uid. A parser that admits when "a uid equals ours" admits every peer.
- On macOS, unprivileged `lsof` cannot see other users' sockets. The client row is then missing and only td's own row is left, which is the exact case where a careless parser fails open.
- "Cache the result per client port (a few seconds)": a cache keyed on the port admits a different user's connection that reuses that ephemeral port inside the TTL. It also barely helps with latency, because every new browser connection gets a new client port.
- `PeerPolicy.uid` is a `number` (`listen.ts:51-58`) and `main.ts:21` passes `process.getuid?.() ?? -1`. Windows owners are SIDs. The plan does not change this contract.

**Fix to plan**
- Specify the match rule for each OS: (a) the row's local endpoint equals the client endpoint, (b) its remote endpoint equals td's server endpoint, and (c) its pid is not td's own pid. Refuse when zero or several rows match.
- Use the same 4-tuple filter on Windows: `Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort <client> -RemotePort <td> -State Established`.
- Drop the per-port cache, or key it on the full 4-tuple and keep it only for the life of that socket (in practice: no cache).
- To fix latency, keep one long-lived probe helper (a PowerShell process that reads queries on stdin) instead of a spawn per connection.
- Change `PeerPolicy` to an opaque `owner: string` (uid or SID) with `isPeerAllowed(owner, own)`.
- Add fixture tests where lsof output contains only td's own row (must refuse) and where both rows are present (must pick the client row).
- Run the probes outside `CommandRunner`/`ActivityBus`, or mark them silent, so each connection does not flood the activity history.

## 2. BLOCKER (phases 1 and 9): the first master push after the trigger fix publishes an unfinished `dev-toolchain`

**Evidence**
- The release job (`.github/workflows/ci.yml:391`, version read at `:421`) skips only a version that is "already on npm". Phase 1 renames the package to `dev-toolchain`, which does not exist on npm, so *every* version is new.
- Phase 9 step 1 makes the `main` → `master` fix "in its own commit" first. The next push to master (any phase PR) then publishes whatever is on master, before phases 3-8 are done and without the maintainer's go-ahead, which breaks the AGENTS.md "Release" rule.
- npm trusted publishing is set up in the package settings, so it cannot be configured for a package that has not been published yet. The first publish needs `NPM_TOKEN`.
- `apps/linux-toolchain/package.json` has `repository.url` = `.../linux-toolkits.git`, but the remote is `trungthaihieu93-dev/dev-toolkits`. `npm publish --provenance` rejects a `repository.url` that does not match the workflow repository.
- `ci.yml:37` (`NX_AFFECTED`) and `:74` (`main-branch-name: main`) also hard-code `main`. Phase 9 only mentions the trigger and the release condition.

**Fix to plan**
- Phase 1: set `"private": true` on `apps/dev-toolchain/package.json` (or add a release guard such as a `workflow_dispatch` input `confirm-first-publish`). Phase 9 removes it only in the maintainer-approved version-bump PR.
- Phase 9: fix all four `main` references together. Set `repository.url` to `dev-toolkits`. Document that the first `dev-toolchain` publish uses `NPM_TOKEN` and that the trusted publisher is configured afterwards.

## 3. MAJOR (phases 2, 6, 7): an elevated run drops the Linux split between root and user steps

**Evidence**
- On Linux, user steps run unprivileged through `runuser` (`libs/core/src/runner.ts` `asUser`). On Windows, phase 2 runs `asUser` "directly". In an admin terminal, every user-scope step runs with the admin token, including remote `irm ... | iex` scripts (bun `install.ps1`, uv, pyenv-win, claude `install.ps1`).
- Over-the-shoulder UAC (a standard user who types a *separate* admin account's credentials) makes `os.userInfo()` return the admin account. All `--scope user` installs, `setUserEnv` and `addUserPath` changes then land in the wrong profile without any error. Phase 2 rejects `--user` on Windows, so the user has no way around this.

**Fix to plan**
- Phase 2: on Windows, compare the token user with the interactive session owner (`(Get-CimInstance Win32_ComputerSystem).UserName` or the owner of `explorer.exe`), and refuse with a clear message when they differ.
- Phase 7: when the run is elevated but no selected step needs admin, warn (or refuse without `--allow-elevated`), so user-scope installs are not run elevated without need.
- Phase 6: download remote installer scripts to a file and run that file, never `irm|iex`. Where a signature exists, check `Get-AuthenticodeSignature` before running.

## 4. MAJOR (phase 2): `WindowsRunner` does not provide the fail-fast behaviour the plan assumes

**Evidence and why it matters**
- Windows PowerShell 5.1 has no equivalent of `set -e` for native commands (`$PSNativeCommandUseErrorActionPreference` needs 7.3 or later). The plan only checks `$LASTEXITCODE` once, at the end of the script, so a failed `winget` in the middle of a script is ignored and the next line still runs.
- With `$ErrorActionPreference='Stop'`, 5.1 turns any *redirected* native stderr (`2>&1`, `2>$null`) into a terminating `NativeCommandError`, even when the exit code is 0. winget and git write progress to stderr.
- Passing the whole script as a `-Command <wrapped>` argument through Node's Windows argument quoting is fragile with embedded `"`, and it is limited by the 32,767-character command line.
- Phase 2 adds a `# shell: bash` header line to every dry run. That contradicts phase 3 and phase 7, which require the Linux dry-run output to be byte-identical.

**Fix to plan**
- Write each script to a per-run temp `.ps1` (UTF-8 **with BOM**: 5.1 reads BOM-less files as ANSI and breaks non-ASCII paths) and run it with `-File`.
- Give the scripts a mandatory `Invoke-Native` helper that throws when `$LASTEXITCODE` ≠ 0 after each native call. Ban `2>&1` on native commands in the snippet builders.
- Print the dry-run shell header only when it is not bash, or drop the byte-identical requirement explicitly.

## 5. MAJOR (phase 2): `psQuote` that doubles only `'` can be broken out of

**Evidence**
- The PowerShell tokenizer treats U+2018, U+2019, U+201A and U+201B as single quotes. A value containing `’` ends a `'...'` literal that only doubles ASCII `'`.
- Home paths such as `C:\Users\D’Angelo` are realistic and are interpolated into scripts (`%USERPROFILE%\flutter`, `addUserPath` values).

**Fix to plan**
- `psQuote` doubles every character in `['\u2018\u2019\u201A\u201B]` and rejects NUL.
- Add these cases to `powershell.spec.ts` and to the parse round-trip test (parse the literal and compare the resulting value).

## 6. MAJOR (phases 3, 6, 7): the declared `needsAdmin` can drift from the real `asRoot` calls, and nvm-windows contradicts itself

**Evidence**
- Phase 3 puts `needsAdmin` on `Toolchain` (the metadata in `toolchains/<id>.ts`). Phase 7 says phase 6 registers the values in `installers/windows/index.ts`. That is two owners, and phase 6 is not allowed to edit the metadata.
- Nothing links the declaration to the real `ic.runner.asRoot` calls. A missing declaration means a mid-run `StepError` after earlier toolchains are already installed.
- Phase 6 nvm-bun says "`nvm use` needs elevation; one root step, *with a warning* if the run isn't elevated". Phase 2 says `asRoot` *rejects* when the run is not elevated, and phase 7 refuses the whole run (exit 2) when any root step is planned. Those cannot all hold. The nvm-windows installer itself normally needs admin too.

**Fix to plan**
- Drop the hand-written `needsAdmin`. Phase 7 pre-checks by running the plan through a `RecordingRunner` (the same installers and choices, with no side effects) and checking whether any call is `root`. That result is authoritative.
- Decide nvm-bun on Windows explicitly: either it needs admin (and the docs say so), or it is a `tryAddon` that is skipped when the run is not elevated.

## 7. MAJOR (phases 3-6): OS-specific `isPresent` and `Choice.platforms` live in files no parallel phase may edit

**Evidence**
- `isPresent` is in the metadata: java checks `listDir('/usr/lib/jvm')` (`toolchains/java.ts:114-115`), and nvm-bun checks `~/.bun/bin/bun` (`nvm-bun.ts:66`, which is `bun.exe` on Windows).
- On macOS and Windows, java's check is always false, so `jenv`'s `requires: ['java']` (`jenv.ts:37`) reinstalls Java on macOS even when a JDK is present.
- Phases 4, 5 and 6 may only edit `installers/<os>/**`. They push `Choice.platforms` edits to an unnamed "follow-up commit" that no phase owns, and `isPresent` is not covered at all.
- Phase 3's catalog invariant "`Choice.platforms` ⊆ toolchain `platforms`" fails as soon as a choice names `macos` while `platforms` is still `['linux']`.
- The snapshots taken in phases 5 and 6 would then change again in that follow-up.

**Fix to plan**
- Make a per-OS installer an object `{ install, isPresent? }` registered in `installers/<os>/index.ts`, so each phase owns its own OS's presence probe.
- Phase 3 writes every `Choice.platforms` up front from the support matrix, which is already the stated authority. Phase 3 also checks the subset invariant against the matrix-declared target platforms rather than the registries that are still empty.

## 8. MAJOR (phase 4): wrong assumptions about Arch and RHEL

**Evidence**
- Arch installs JDKs at `/usr/lib/jvm/java-21-openjdk`, with no `-<suffix>`. The java and jenv scripts glob `java-*-openjdk-*`: `java.ts:80,87,94` (set-default through `compgen`), `java.ts:115` (`isPresent`) and `jenv.ts:20`. On Arch, java's set-default fails, `isPresent` is always false, and jenv registers nothing. The plan's line "jenv unchanged (it scans `/usr/lib/jvm`)" is false for Arch.
- Arch also has no `update-alternatives` (`java.ts:96-97`); it uses `archlinux-java`.
- `dnf config-manager addrepo` is dnf5 syntax (Fedora 41 and later). RHEL, Rocky and Alma 9 use dnf4 `config-manager --add-repo` from `dnf-plugins-core`. Docker's repo path also differs by distro (`linux/fedora` vs `linux/rhel` or `linux/centos`).
- The plan never says how pacman refreshes its database. Running `pacman -Sy <pkg>` is an unsupported partial upgrade, and running `-S` on a stale database returns 404s. `prepareSystem` today runs `apt-get update` (`apps/linux-toolchain/src/cli/execute.ts:93-110`).

**Fix to plan**
- Phase 4 adds per-distro JDK globs and an Arch set-default (`archlinux-java set java-N-openjdk`). Phase 4 also writes Arch-aware java `isPresent` and jenv globs (this depends on finding 7).
- Branch dnf4 vs dnf5 on `dnf --version`, and pick the Docker repo by `ID`.
- Define `basePackages`/refresh per manager: `pacman -Syu --noconfirm`, and say in the docs that the CLI runs a full system upgrade on Arch; `dnf makecache` for dnf.

## 9. MAJOR (phase 5): macOS ships bash 3.2 and BSD tools; "same flow as Linux" breaks

**Evidence**
- `toolchains/android.ts:85` uses `mapfile` (bash 4 or later), which fails on `/bin/bash` 3.2.
- `github-release.ts:125` and `java.ts:61` use `sha256sum -c`, which is not guaranteed on macOS (use `shasum -a 256 -c`).
- Phase 5 says flutter/android follow the "same flow as Linux" and reuses `installGithubBinary`.

**Fix to plan**
- Phase 3/5: snippet builders and macOS installers target bash 3.2 and POSIX/BSD tools. Add a `sha256Check(file, expected)` builder per OS, and replace `mapfile` with a `while read` loop.
- Add a test that greps generated macOS scripts for banned constructs (`mapfile`, `readarray`, `declare -A`, `${x,,}`, `sha256sum`, `sed -i ` without a suffix, `readlink -f`). The macOS CI smoke test should include android or flutter in dry-run under `/bin/bash`.

## 10. MAJOR (phases 3 and 5): Homebrew bootstrap and PATH within one run are under-specified

**Evidence**
- Running as root (`sudo npx`), user steps go through `sudo -u <user> -H`. The Homebrew installer needs the *user's* sudo (and admin-group membership). With `NONINTERACTIVE=1` it fails without a cached sudo timestamp, which the user under `sudo -u` does not have. In the non-root path, `ensureSudo` (`runner.ts`) runs only before a root step, not before the brew bootstrap.
- `USER_ENV` (`libs/core/src/context.ts`) does not add `/opt/homebrew/bin`. Later `bash -lc` steps see brew only if `~/.bash_profile` exists.
- Creating `~/.bash_profile` stops bash login shells from reading an existing `~/.profile` (bash reads only the first of `.bash_profile`, `.bash_login`, `.profile`), which silently drops the user's config.
- Phase 5 hard-codes `<prefix>` in the profile block, while its Risks section says the prefix "is never hard-coded, `brew --prefix` at run time". `brew --prefix` cannot run before brew is on PATH.

**Fix to plan**
- On macOS, `USER_ENV` evals `brew shellenv` from `/opt/homebrew/bin/brew` or `/usr/local/bin/brew`, whichever exists.
- `writeUserProfileBlock` creates `~/.bash_profile` only together with `[ -f ~/.profile ] && . ~/.profile`.
- On macOS, refuse a root run with a clear message ("run as your user; brew refuses root"), or bootstrap brew before any `sudo -u`. Call `ensureSudo` before the brew bootstrap.
- Choose the prefix by `uname -m` inside the script, and warn under Rosetta (`sysctl -n sysctl.proc_translated` = 1).

## 11. MAJOR (phase 3): `addUserPath` through `[Environment]::SetEnvironmentVariable` damages the user's PATH

**Evidence**
- `GetEnvironmentVariable('Path','User')` returns the *expanded* value. Writing it back with `SetEnvironmentVariable` stores it as `REG_SZ`, so existing `%USERPROFILE%\...` entries (`REG_EXPAND_SZ`) become literal fixed paths, permanently.
- The plan checks `bash -n` and the PowerShell parser, but neither catches this.

**Fix to plan**
- Read `HKCU:\Environment` `Path` with `GetValue('Path','', 'DoNotExpandEnvironmentNames')`. Compare entries case-insensitively and ignore a trailing `\`. Write with `Set-ItemProperty -Type ExpandString`, then broadcast `WM_SETTINGCHANGE` (for example, call `SetEnvironmentVariable` once on a dummy variable).
- Unit-test it against a mocked registry value that contains `%USERPROFILE%`.

## 12. MAJOR (phases 6 and 9): `--scope user` is not available for every package, and CI never tests the non-elevated path

**Evidence**
- winget fails with "no applicable installer" when a package has no installer for the requested scope. It does not fall back. MSI/NSIS packages in the matrix (Go, LLVM, CMake, Temurin, nvm-windows) commonly publish only machine scope.
- The planned probe `winget show --id <id> -e` proves only that the id exists, not that a user-scope installer exists.
- GitHub-hosted `windows-latest` runs as an administrator with UAC off, and `macos-latest` has passwordless sudo and Homebrew preinstalled. The "go python in user scope" smoke test, the elevation refusal and the brew bootstrap are never exercised as a real user would hit them.

**Fix to plan**
- The phase 9 probe parses `winget show --id X -e` installer `Scope` entries (or the manifest) and records which scopes exist. Phase 6 uses `--scope user` only when that scope exists; otherwise the package is `scope: 'machine'`, so the run needs admin through finding 6.
- In CI, run one Windows step through `runas /trustlevel:0x20000` (a limited token), or at least assert the exit-2 refusal with a forced non-elevated context. Add a macOS job step that runs with `brew` hidden from PATH, to exercise the bootstrap in dry-run.

## 13. MAJOR (phase 8): the PTY plan leaves the /proc-only process tree and the "kill the whole session" invariant unsolved on macOS and Windows

**Evidence**
- `pty/process-tree.ts` is entirely `/proc` (`ttyOf` reads `/proc/<pid>/fd/0`, and `childPids`/`sessionPids` read `/proc/<pid>/task/*/children`). Resizing (`pty-session.ts:220-230`) needs the tty that `ttyOf` provides.
- Phase 8 says "resize with `stty -f <tty>`" but gives no way to find the tty on macOS.
- Without `setpriv --pdeathsig`, a SIGKILLed or crashed td leaves the shells running on macOS.
- On Windows, `child.kill()` kills only `powershell.exe`, not its children, which breaks the AGENTS.md invariant. A pipe cannot deliver Ctrl+C, so a running `ping -t` cannot be interrupted. xterm sends `\r`, while the pipe needs `\n`.

**Fix to plan**
- macOS: find the tty and the session with `ps -o pid=,ppid=,sess=,tty= -ax` (through the existing probe layer, with no shell strings), and kill with `kill(-pgid)`. Add a watchdog: the shell wrapper exits when td's pid disappears, as a replacement for pdeathsig.
- Windows: kill the tree with `taskkill /T /F /PID` through `CommandRunner` on close and on every td exit path, translate `\r` to `\r\n`, and map Ctrl+C in the UI to "stop: restart the session".
- Add per-OS td-signals integration tests (already listed) that assert no orphaned processes after td is SIGKILLed or terminated.

## 14. MAJOR (phase 8): the Windows PowerShell profile path cannot be sandboxed with `USERPROFILE`

**Evidence**
- `$PROFILE.CurrentUserAllHosts` is under the *Documents* known folder, which is often redirected to OneDrive. Setting `USERPROFILE` does not move it.
- Phase 8 sandboxes Windows tests with "temporary `USERPROFILE`/`APPDATA`/`LOCALAPPDATA`", so a FileStore that resolves the profile through PowerShell or `GetFolderPath('MyDocuments')` writes to the developer's real profile. That breaks the "tests never touch the real dotfiles" invariant.
- The profile path also differs by edition: `Documents\WindowsPowerShell` (5.1) vs `Documents\PowerShell` (7). Phase 8 does not say which shell the pipe session starts, so the edited file and the running shell may not match.

**Fix to plan**
- Resolve the profile directory once, through an injectable `documentsDir` (the env override `TD_DOCUMENTS_DIR` in the sandbox, `GetFolderPath('MyDocuments')` otherwise). The sandbox must always set that override, and FileStore asserts the resolved path is inside the sandbox root when `TD_SANDBOX` is set.
- Pick one edition per install (pwsh when present, otherwise 5.1), and use it for both the editor and the pipe session.

## 15. MAJOR (phases 7, 9, 10): other work needed for docs and cross-OS CI is not planned

**Evidence**
- Phase 7 filters `cli/list.ts` to "only show toolchains and choices for the current platform". The docs generator runs `list --json` on Linux (`docs.yml`), so Windows-only and macOS-only choices (and `platforms` data for them) never reach the per-OS docs promised in phase 10.
- `apps/term-dashboard/project.json:65` builds with `rm -rf ... && cp -R ...`, which fails under cmd.exe. Phase 9's `os-matrix` job (`bun run e2e`, which builds) and phase 7's "run on this Windows dev machine" check both hit it.
- Many existing specs shell out to `bash -n` (`libs/toolchains/src/toolchains/*.spec.ts`, `libs/core/src/shell.spec.ts`, `runner.spec.ts`), and td's suite assumes `/proc`, `setpriv` and gsettings. No phase owns gating these by OS before `bun run test` runs on macOS and Windows.
- The `node-compat` steps use bash-style multi-line `node -e '...'`, which needs `shell: bash` on Windows.

**Fix to plan**
- Phase 7: `list --json` always returns the full catalog with `platforms`. Only the interactive/text views filter (or add `--platform all`).
- Phase 9 (or phase 1): replace the `rm`/`cp` commands with a small cross-platform Node script or Nx's copy, add `it.skipIf` OS gates to the Linux-only specs (the `bash -n` checks may keep running on Windows through Git Bash, with an explicit `bash` path), and set `defaults.run.shell: bash` in the workflows.
