---
phase: 8
title: "td cross-platform"
status: completed
priority: P2
effort: "22h"
dependencies: [2]
---

# Phase 8: td cross-platform

## Goal
`td` (`dev-term-dashboard`) runs on Linux, macOS and Windows: shell config editing, Ghostty (Linux and macOS), Windows Terminal (Windows), Ptyxis and GNOME Terminal (Linux only), and the embedded terminal. Every security invariant in AGENTS.md "td" still holds.

## Linux-only pieces today (`binary/apps/term-dashboard/src/`)
| Piece | Linux | macOS | Windows |
|---|---|---|---|
| Peer-owner check (`server/peer-uid.ts`, `listen.ts`) | `/proc/net/tcp` uid | `lsof -nP -iTCP@127.0.0.1:<port> -F pu` → pid/uid via CommandRunner | `Get-NetTCPConnection -LocalPort <client port>` → `OwningProcess` → owner SID (`Get-CimInstance Win32_Process` `GetOwnerSid`) compared with td's SID |
| PTY (`pty/pty-session.ts`) | `setpriv` + `script -qfec`, `stty -F` | BSD `script -q /dev/null $SHELL -il`, resize `stty -f <tty>`, kill via process group (no `setpriv`; td's exit handler kills the group) | pipe-backed `powershell.exe -NoLogo` (no PTY): resize is a no-op, and the UI shows a "limited terminal on Windows" notice |
| Instance file (`server/instance.ts`) | `$XDG_RUNTIME_DIR` | `$TMPDIR/term-dashboard` (per user, 0700) | `%LOCALAPPDATA%\term-dashboard` |
| Settings and backups | `~/.config/term-dashboard` | same (XDG fallback) | `%APPDATA%\term-dashboard` |
| Syntax check (`files/file-store.ts`) | `bash/sh/zsh -n` | same | PowerShell profile: the PowerShell parser via CommandRunner |
| Atomic write | rename + mode | same | rename can fail when the target is open: retry with backoff, and skip mode bits |
| Refuse root | uid 0 | uid 0 | refuse an elevated (Administrator) token |
| Native terminals | Ghostty, Ptyxis, GNOME Terminal | Ghostty (`~/Library/Application Support/com.mitchellh.ghostty/config` + XDG path) | Windows Terminal `settings.json` (stable, preview and unpackaged paths) |
| Shells | bash, zsh | bash, zsh | PowerShell profile (`$PROFILE.CurrentUserAllHosts`), with the managed block markers `# >>> term-dashboard >>>` unchanged |

## Design notes
- Add `system/platform.ts` in td that reuses `detectPlatform` from `@dev-toolchain/core`. Services register per platform, and the inventory route reports only the available ones.
- Windows Terminal: a new codec in `binary/libs/term-config/src/windows-terminal/` that reads and writes JSONC while keeping comments. Edit only `profiles.defaults`, the `profiles.list[]` appearance keys and `schemes`. Validate before writing. A new web page under `binary/apps/term-dashboard-web/src/features/windows-terminal/`.
- PowerShell shell model: managed-block codec reuse from `libs/term-config/src/shell/`, with a PowerShell form model (aliases, env vars, prompt, PSReadLine options), kept minimal and parallel to the bash/zsh form.
- The peer-owner check keeps failing closed. Any probe error refuses the connection. A per-port result cache (a few seconds) limits process spawns on macOS and Windows.
- Values still reach the PTY shell through the environment, never through interpolation.

## Files
- Modify: `server/peer-uid.ts` (split into `peer-owner/{linux,macos,windows}.ts` + index), `server/listen.ts`, `pty/pty-session.ts` (+ `pty/pipe-session.ts`), `pty/process-tree.ts`, `server/instance.ts`, `files/file-store.ts`, `settings/*`, `server/services.ts`, `server/routes/inventory.ts`, `testing/sandbox.ts` (Windows: temporary `USERPROFILE`/`APPDATA`/`LOCALAPPDATA`).
- Create: the `libs/term-config` Windows Terminal codec and PowerShell profile model (+specs), the web feature pages, and a terminal notice component.
- Modify: `binary/apps/term-dashboard/package.json` (`os`, description), and the td README.

## Steps
1. Write the peer-owner strategies with fixture-driven parser tests (lsof `-F` output, the PowerShell JSON output). Integration tests run on the matching CI OS.
2. Add the macOS PTY and the Windows pipe session, with tests that inject spawn. A td-signals integration test runs per OS.
3. Make the paths, instance file, settings and FileStore Windows-safe, with sandbox tests on every OS.
4. Add the Windows Terminal codec, service, routes and page.
5. Add the PowerShell profile shell page.
6. Update the README safety model for macOS and Windows.

## Verification
- `cd binary && bun --bun nx test term-config term-dashboard term-dashboard-web && bun --bun nx e2e term-dashboard-e2e` on Linux, macOS and Windows CI.
- A manual check on this Windows machine: `bun run dev:td` with a sandboxed `USERPROFILE` (never the real profile in tests).

## Risks
- `lsof` and `Get-NetTCPConnection` latency on every connection. Cache the result per client port, and measure it.
- A pipe-backed PowerShell has no echo or line editing in some modes. Accept this and document it. Revisit ConPTY only with an approved native dependency.
- The Windows Terminal settings file is rewritten by WT while it is running. The mtime 409 check already covers this.

## Red-team amendments
These amendments come from `reports/red-team-review.md`. Where they conflict with the text above, they win.

- **Peer owner (blocker fix).** On every OS, match the full connection: the client-side socket row whose local end = the client endpoint AND whose remote end = td's server endpoint, as `findPeerUid` does today (`server/peer-uid.ts:103-112`). An `lsof` row for td's own accepted socket (local = server) must never match. Owner identity is an opaque string: the uid on POSIX and the SID on Windows (`Get-CimInstance Win32_Process` → `GetOwnerSid`), compared with td's own. Drop the per-port cache. If latency needs one, key it by the full connection and the owning pid, with a TTL under 1 s. Every error or ambiguous result (0 or more than 1 matching rows) refuses the connection. Add tests that feed td's own socket row and a reused port.
- **Process tree.** `pty/process-tree.ts` reads `/proc`. On macOS use `ps -axo pid,ppid,pgid,tty` through CommandRunner (to find the shell's tty for `stty -f` and to kill the session's process group). On Windows use `taskkill /T /F /PID <pid>` for the tree. Without `setpriv --pdeathsig` on macOS and Windows, cleanup on td death relies on td's exit handlers. A startup sweep kills orphans recorded in the instance file.
- **Pipe session limits.** Ctrl+C becomes "stop the running command" (kill the child's process tree, then restart the prompt). Convert CRLF output for xterm. No raw mode: the UI notice lists these limits.
- **PowerShell profile paths.** `Documents` can be redirected to OneDrive, so do not derive the path from `USERPROFILE`. td resolves the profile paths through an injectable resolver, called `[Environment]::GetFolderPath('MyDocuments')` in production. The sandbox injects temporary paths, and a test asserts that no resolved path is outside the sandbox. Windows PowerShell 5.1 (`WindowsPowerShell\profile.ps1`) and PowerShell 7 (`PowerShell\profile.ps1`) are two separate file ids.

## Implementation notes
- Done by a delegated agent in an isolated worktree, merged in `9d6d6f7`. The details are in `reports/td-cross-platform-report.md`.
- Verified: lint, test, build and e2e on Windows and Linux (WSL), plus a sandboxed manual smoke test on Windows (inventory, the PowerShell profile page, same-user admission, 401 without a token).
- Not verified: macOS (fixtures only), PowerShell 7, and a real Windows Terminal settings file (fixture only).
- Known limit: the Windows peer-owner check costs about 2 s per new connection, because it runs PowerShell each time; a long-lived helper process would remove that cost.
- Added `TD_DOCUMENTS_DIR` (absolute paths only) so sandboxed tests and smoke runs never resolve the real Documents folder.
