# td cross-platform (phase 8): report

Branch `worktree-agent-a93fb548ea86e592f`, based on `57fc7e4`.

## What was done

- **Peer-owner check** (`server/peer-owner/`): one strategy per OS, each matching
  the full connection (local end = client, remote end = td's server) and
  failing closed on an error or on 0 or more than 1 matching rows. Linux reads
  `/proc/net/tcp{,6}` (both files together now, so a match in each is
  ambiguous). macOS parses `lsof -n -P -w -iTCP:<port> -F pun`. Windows runs
  `Get-NetTCPConnection`, then `Win32_Process.GetOwnerSid`, and compares the
  SID with td's own. The port goes through `TD_CLIENT_PORT`. Owners are opaque
  strings, and nothing is cached. Fixture tests cover td's own accepted socket
  and a reused port on all three OSes.
- **Identity** (`system/identity.ts`): one PowerShell run gives the SID, the
  elevation (td refuses an elevated token, as it refuses root) and the
  Documents folder (`GetFolderPath('MyDocuments')`).
- **PTY**: on macOS, BSD `script -q /dev/null /bin/sh -c 'exec "$TD_SHELL" -il'`
  with `ps -axo pid=,ppid=,pgid=,tty=` through CommandRunner, `stty -f`, and
  cleanup of the process group and tty. On Windows, `pty/pipe-session.ts`: a
  line editor (echo, Backspace, Ctrl+U, escape sequences dropped), a filter for
  PowerShell's echo of each line, LF to CRLF, and Ctrl+C running
  `taskkill /T /F` and then a new PowerShell. Resize does nothing. Values still
  travel only through the environment. Terminal pids are recorded in the
  instance file, and a startup sweep ends orphans after checking their
  identity.
- **Paths and files**: instance file in `$TMPDIR` (macOS) or `%LOCALAPPDATA%`
  (Windows); settings and backups in `%APPDATA%\term-dashboard`. FileStore uses
  per-platform file ids and roots, retries the rename on Windows
  (`system/atomic-rename.ts`), sets no mode bits there, and checks profiles
  with the PowerShell parser (`powershell.exe` or `pwsh`) and Windows Terminal
  settings as JSONC. The sandbox redirects
  `USERPROFILE`/`APPDATA`/`LOCALAPPDATA`/`TEMP`/Documents.
- **Native terminals**: Ghostty's two Application Support files on macOS (four
  in load order). Windows Terminal through a comment-keeping JSONC codec
  (`libs/term-config/src/windows-terminal/`) that edits only the appearance
  keys of `profiles.defaults` and `profiles.list[]`, and `schemes`, with a
  service, routes and a web page. Ptyxis and GNOME Terminal stay Linux-only,
  and the inventory reports only what the platform has.
- **PowerShell profiles**: 5.1 and 7 are two file ids. The managed block uses
  unchanged markers, keeps CRLF and a BOM, and has a form for aliases,
  variables, prompt and PSReadLine (`-PredictionSource` on its own guarded
  line, because PSReadLine 2.0 in 5.1 lacks it). There are a page, routes, and
  a test that every resolved path stays inside the sandbox.
- **Web**: per-platform navigation, Windows Terminal and PowerShell pages, the
  "Limited terminal on Windows" notice listing the limits, and the Ghostty
  reload shortcut per platform.
- **Docs**: td README (pages per OS, safety model, sandboxed testing on macOS
  and Windows, `TD_DOCUMENTS_DIR`); `package.json` description and
  `os: [linux, darwin, win32]`.

Found and fixed along the way:

- `resolve()` refused a missing file under a short-named (`TONYTH~1`) or
  symlinked parent.
- The shell page briefly showed stale drafts, which made its read-only test
  flaky under load.
- The fixtures had CRLF on Windows checkouts.

## Verified

| Check | Windows 11 (this PC) | Linux (WSL Ubuntu 26.04) |
| ----- | -------------------- | ------------------------ |
| `nx run-many -t lint,test -p term-config term-dashboard term-dashboard-web` | pass | pass |
| `nx build term-dashboard` | pass | pass |
| `nx e2e term-dashboard` | 12 pass, 8 skipped | 15 pass, 5 skipped |
| `nx format:check --all` | n/a (CRLF checkout) | pass |

- Windows-only tests that ran for real: SID peer check on a live socket, the
  PowerShell parser check, dot-sourcing hostile values, the pipe terminal
  (command, environment value, Ctrl+C restart), PowerShell profile save in the
  e2e, and a real orphaned PowerShell swept (`conhost.exe` and the test runner
  left alone).
- Manual smoke test on this PC: td from source with sandboxed
  `USERPROFILE`/`APPDATA`/`LOCALAPPDATA`/`TD_DOCUMENTS_DIR`. Same-user
  connections were admitted, `/api/inventory` answered `platform: windows`
  with every path inside the sandbox, the PowerShell profile page answered and
  saved through the parser, and a call without a token got 401. Every process
  started was stopped.
- e2e skips: Windows skips bash/zsh saves, the Linux PTY echo, Ghostty, Ptyxis
  and the Linux signal tests. Linux skips the Windows tests, Ghostty and Ptyxis
  (not installed in WSL).

## Not verified

- **macOS**: no Mac here. The lsof parser, the `ps` parser, the BSD `script`
  argv, the Ghostty paths and the orphan rules are covered by fixtures only.
  Gated live tests (`macosPeerOwner on this Mac`, `PtySession on macOS`) run
  only on a Mac or in CI.
- **PowerShell 7 (`pwsh`)**: not installed here; its parser check and the pipe
  session under `pwsh` are untested (the check reports "skipped" without it).
- **Windows Terminal**: no settings file on this PC; the codec and routes are
  tested against a captured-format fixture only.
- **Windows latency**: about 2 s per new connection (one PowerShell run each).
  It works, but the first dashboard load is slow. A long-lived PowerShell
  helper or a native socket query would fix it; neither is part of this phase.
- **AGENTS.md** still describes the peer check as `/proc/net/tcp` and the
  refusal as root only. It was not in this phase's file list; the docs phase
  should update the td invariants.
