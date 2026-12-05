# dev-term-dashboard (`td`)

A local web dashboard for terminal and shell configuration on Linux, macOS
and Windows. Running `td` starts a server on `127.0.0.1`, prints a one-time
launch URL and opens it in the browser. The dashboard edits what the platform
has:

| Page                       | Linux | macOS | Windows |
| -------------------------- | ----- | ----- | ------- |
| Ghostty                    | yes   | yes   |         |
| Ptyxis, GNOME Terminal     | yes   |       |         |
| Windows Terminal           |       |       | yes     |
| bash, zsh                  | yes   | yes   |         |
| PowerShell 5.1 and 7       |       |       | yes     |
| Terminal (shell in a page) | pty   | pty   | limited |

- **Ghostty**: every key of the installed version (from
  `ghostty +show-config --default --docs`), with theme and font pickers. td
  edits `~/.config/ghostty/config.ghostty` and `~/.config/ghostty/config`
  (Ghostty loads them in that order, so the later one wins), on macOS also
  `config.ghostty` and `config` in
  `~/Library/Application Support/com.mitchellh.ghostty` (loaded after the
  first two), and lists `config-file` includes read-only.
- **Ptyxis and GNOME Terminal**: global settings, shortcuts and profiles
  (create, duplicate, rename, set default, delete), generated from the
  installed gsettings schemas. GNOME Terminal appears only when its schema is
  installed.
- **Windows Terminal**: the appearance settings (color scheme, font, cursor,
  colors, opacity, acrylic, background image, padding, and a few more) of
  `profiles.defaults` and of each profile, and color schemes, in the
  `settings.json` of Windows Terminal, Windows Terminal Preview and an
  unpackaged install. td edits only those keys; comments and every other
  setting stay as they are.
- **bash and zsh**: a form for aliases, exports, PATH entries, history options
  and oh-my-zsh theme and plugins, which writes only inside td's managed
  blocks, and a full-file editor for every shell file.
- **PowerShell**: the profile of Windows PowerShell 5.1
  (`Documents\WindowsPowerShell\profile.ps1`) and of PowerShell 7
  (`Documents\PowerShell\profile.ps1`), each with a form for aliases,
  environment variables, the prompt and PSReadLine options, which writes
  only inside td's managed block, and a full-file editor.

Every command td runs (syntax checks, `gsettings`, `ghostty`, PowerShell's
parser) streams live to an activity panel, and a Terminal page runs your shell
in the browser.

## Install

Requires Node.js 22.13 or newer (or Bun) on Linux, macOS or Windows. Ghostty,
Ptyxis, GNOME Terminal, Windows Terminal, zsh and PowerShell 7 are optional;
pages for missing programs say so. The Terminal page needs `script` and
`setpriv` from util-linux on Linux, and `script`, `stty` and `ps` (built in)
on macOS.

The package is not on npm yet (see [Maintainer notes](#maintainer-notes)).
Once it is published:

```sh
npx dev-term-dashboard        # or: bunx dev-term-dashboard
npm install -g dev-term-dashboard && td
```

Until then, build and link it from this repository (see
[Local development](#local-development)).

## Usage

```sh
td                  # start (or reopen the running instance) and open the browser
td --no-open        # print the launch URL only
td --port 0         # pick a free port
td --help
```

| Flag            | Meaning                                                     |
| --------------- | ----------------------------------------------------------- |
| `--port <n>`    | Port on `127.0.0.1`; `0` picks a free port. Default: `4777` |
| `--no-open`     | Print the launch URL without opening a browser              |
| `-v, --version` | Print the td version                                        |
| `-h, --help`    | Show help                                                   |

The launch URL carries a single-use code that expires after 60 seconds. If it
expires, run `td` again: when td is already running, the second `td` asks it
for a new code, prints the URL, opens the browser and exits 0 without starting
another server. With `--no-open`, or on Linux without `DISPLAY` or
`WAYLAND_DISPLAY`, td only prints the URL in your terminal.

Exit codes: `0` success, `1` error, `2` usage error, and `129`, `130` or `143`
after SIGHUP, SIGINT or SIGTERM. Stopping td by any of these signals ends every
terminal it opened, background jobs included, and closes the connections of
open dashboard tabs, so td exits at once even while a tab is open. On Windows,
Ctrl+C and closing the console window stop td the same way.

Settings (theme, the shell for the Terminal page) are kept in
`~/.config/term-dashboard/settings.json` (Linux, macOS; `$XDG_CONFIG_HOME`
when set) or `%APPDATA%\term-dashboard\settings.json` (Windows).

### The Terminal page on Windows

Windows has no `script`, and td takes no native module (ConPTY), so on Windows
the Terminal page runs PowerShell on plain pipes. The page says so above the
terminal. What that means:

- Input is sent a line at a time when you press Enter; Backspace and Ctrl+U
  edit the line, and there is no tab completion or history (arrow keys).
- What you type is shown by td, so a password prompt shows the password.
- Full-screen programs (editors, pagers) do not work, and window size
  changes do not reach programs.
- Ctrl+C stops a running command by ending PowerShell's whole process tree
  (`taskkill /T /F`) and starting a new PowerShell: variables and the current
  folder are lost.

The page runs Windows PowerShell 5.1, or the `powershell.exe`/`pwsh.exe` set
as the Terminal shell in the settings; other programs are refused.

## Safety model

td edits real dotfiles and terminal settings and offers a shell in the
browser, so it is built to be reachable only by you and to keep every change
reversible.

- **Loopback only.** The server binds `127.0.0.1` and nothing else. There is no
  option to listen on another interface.
- **Your connections only.** Loopback is shared by every user on the machine,
  so connections from other local users are refused by their owner: for each
  accepted connection td finds the socket whose local end is the
  connection's client end and whose remote end is td's server, and closes the
  connection, before reading anything, unless that socket is yours. td's own
  accepted socket never counts, and no result is cached.
  - Linux: the uid from `/proc/net/tcp` and `/proc/net/tcp6`.
  - macOS: the uid from `lsof -n -P -iTCP:<client port> -F pun`.
  - Windows: `Get-NetTCPConnection` gives the process that owns the socket,
    and that process's owner SID (`Win32_Process.GetOwnerSid`) must be your
    SID. This runs PowerShell for every new connection, about 2 seconds on a
    typical PC; browsers reuse their connections, so it is mostly felt when
    the dashboard first loads.

  A connection whose owner cannot be found, or that matches no socket or
  more than one, is refused too. A probe that fails for any reason refuses.

- **Session tokens.** Every API call and the terminal WebSocket need a
  256-bit session token. The browser gets one by redeeming the single-use
  launch code from the URL fragment (`#c=...`); every redemption gets its own
  token, and all tokens end when td stops. td prints one line on its terminal
  each time a code is used, so a session you did not start is visible; stop
  td with Ctrl+C if you see one.
- **Launch code.** The code in the launch URL is single-use and expires
  after 60 seconds. It is passed to the program that opens the browser
  (`xdg-open`, `open`, or the Windows URL handler) and to the browser, so
  other local users may see it in the process list, but it is only useful to
  you: their connections are refused by the peer check. The session token
  itself never appears in a URL or in a process argument list.
- **Second start.** A second `td` reads a separate instance secret from the
  instance file to mint new codes: `$XDG_RUNTIME_DIR/term-dashboard/instance.json`
  on Linux, `$TMPDIR/term-dashboard/instance.json` on macOS (both in a 0700
  folder, file mode 0600, owned by you), and
  `%LOCALAPPDATA%\term-dashboard\instance.json` on Windows, which has no mode
  bits: there the file is private because your `%LOCALAPPDATA%` is. Before
  it sends the secret, the running instance must prove it knows that secret
  (an HMAC of a fresh challenge) and its pid must be one of your processes;
  otherwise the file is treated as stale and a new server starts.
- **Host and Origin checks.** Requests whose `Host` is not
  `127.0.0.1:<port>` or `localhost:<port>` get 403 (DNS rebinding), and so do
  cross-origin API calls and WebSocket upgrades. File saves are limited to
  1 MB, terminal messages to 64 KB, and at most 4 terminals run at once.
  Every response forbids framing (`X-Frame-Options: DENY`,
  `Content-Security-Policy: frame-ancestors 'none'`).
- **Bounded memory.** When the browser cannot keep up with a terminal (for
  example `yes`), td stops reading its output until the browser catches up,
  so the program waits instead of td's memory growing.
- **No root, no Administrator.** td refuses to start its server as root, and
  on Windows with an elevated (Run as administrator) token.
- **Terminals end with td.** On Linux every terminal runs under
  `setpriv --pdeathsig HUP`. On macOS, `script` ends when td's pipe to it
  closes, which hangs up the shell; on Windows, PowerShell ends with td
  (Node starts its children in a job object that ends with it, and in tests
  PowerShell also ended with a td killed outright under Bun). Both also record each
  terminal's pid in the instance file: if td dies without its exit handlers,
  the next `td` ends what is left, after checking that each pid is still
  that terminal (`script`, orphaned, leading its own process group on macOS;
  `powershell.exe` or `pwsh.exe` whose parent was that td on Windows), so a
  reused pid is never touched.
- **Allowlisted files.** The browser names files by id, never by path. td
  writes only the files of its platform: `~/.bashrc`, `~/.bash_profile`,
  `~/.bash_aliases`, `~/.profile`, `~/.zshrc`, `~/.zshenv`, `~/.zprofile` and
  the Ghostty files on Linux and macOS; the two PowerShell profiles and the
  three Windows Terminal `settings.json` files on Windows. It refuses
  symlinks that lead outside your home or config folder (the Documents
  folder for PowerShell profiles, `%LOCALAPPDATA%` for Windows Terminal).
- **The real Documents folder.** OneDrive can move Documents, so td asks
  Windows for it (`[Environment]::GetFolderPath('MyDocuments')`) instead of
  assuming `%USERPROFILE%\Documents`.
- **Managed blocks.** The shell and PowerShell forms write only between
  `# >>> term-dashboard >>>` and `# <<< term-dashboard <<<` (and, for
  oh-my-zsh theme and plugins, a `term-dashboard-omz` block right above
  `source $ZSH/oh-my-zsh.sh`). Everything else in the file is kept as is,
  CRLF line endings and a byte order mark included. Values go in as literal
  single-quoted strings; alias commands and the prompt are code you write,
  one line with balanced braces.
- **Windows Terminal: only appearance and schemes.** td changes only the
  appearance keys and color schemes you edit, splicing each value into the
  file, so comments, key order and every other setting (actions, key
  bindings, command lines) stay byte for byte.
- **Check, diff, backup, atomic write.** Each save shows a diff first. The
  candidate is checked with `bash -n`, `zsh -n`, `sh -n` (for `~/.profile`,
  which `/bin/sh` reads at login), `ghostty +validate-config`, the PowerShell
  parser of the profile's edition (`powershell.exe` or `pwsh`; it parses and
  never runs the profile), or td's JSONC parser for Windows Terminal, and a
  failed check writes nothing. Then the current file is copied to a
  timestamped backup, and the new content replaces it atomically with the
  same mode (on Windows, which has no mode bits, td retries the rename for
  up to about a second while another program, such as Windows Terminal, has
  the file open). A file changed on disk since it was loaded is never
  overwritten (the
  dashboard asks you to reload), and saves to the same file from two tabs
  run one after the other, so one of them is told to reload. This holds when
  two of the files are one file through a symlink (`~/.bash_profile` pointing
  at `.profile`, for example). A Ghostty save
  that touches both files checks both first; if writing the second fails, the
  first is put back from its backup. When `config` and `config.ghostty` are
  one file through a symlink, td treats them as one: it edits and saves the
  file once, as `config`, and reports no conflicts between them.
- **Only UTF-8 is edited.** A file that is not valid UTF-8 is shown read-only
  with the reason, and td refuses to save it or restore a backup that is not
  UTF-8, so it never rewrites bytes it could not decode. A UTF-8 file keeps a
  leading byte order mark through saves from the forms and the raw editor.
  Edit other files in a text editor.
- **gsettings, never dconf.** Terminal settings go through `gsettings` only.
  Before the first change of each run, and again right before every restore,
  td saves a JSON backup of every installed terminal's settings.
- **The activity panel shows what td ran.** It lists every command td runs
  with its output, including syntax-check messages, which can quote a line of
  your rc file. It stays in td's memory and in the authenticated browser
  only.

## Backups and restore

Backups live in `~/.local/state/term-dashboard/backups/` (or
`$XDG_STATE_HOME/term-dashboard/backups/`) on Linux and macOS, and in
`%APPDATA%\term-dashboard\backups\` on Windows, one folder per save named
`YYYYMMDDTHHMMSSZ` (UTC). On Linux and macOS folders are mode 0700 and files
0600; on Windows they are as private as your `%APPDATA%`.

- **In the dashboard:** the Backups page lists every file backup (newest
  first) and every gsettings backup. Restoring a file shows the diff and takes
  a new backup of the current content first. Restoring a gsettings backup
  first saves the current settings as a new backup (so the restore can be
  undone by restoring that one), then resets the terminal's settings to the
  saved values and removes profiles created after it. If some keys cannot be
  set, td sets the rest and lists the failed keys. The Ptyxis and GNOME
  Terminal pages also have "Restore backup".
- **By hand:** a file backup is a plain copy named after its file id, so
  restoring is a copy, for example:

  ```sh
  ls ~/.local/state/term-dashboard/backups/
  cp ~/.local/state/term-dashboard/backups/20261108T071500Z/zshrc ~/.zshrc
  ```

  gsettings backups are `gsettings.json` files with the non-default keys of
  each schema; restore them from the dashboard.

## Local development

From `binary/` in the repository:

```sh
bun run dev:td        # td from source on 127.0.0.1:4777 plus Vite on http://localhost:5173
bun run link:td       # build, then `bun link` the package, so `td` runs the built bundle
bun run unlink:td     # remove the link
bun --bun nx test term-dashboard
bun --bun nx test term-config
bun --bun nx test term-dashboard-web
bun --bun nx e2e term-dashboard     # builds, then runs the bundle in a throwaway HOME
```

`dev:td` passes the hidden `--dev-origin http://localhost:5173` flag, so the
server accepts the Vite dev server as an origin; open the launch URL it prints.
After `link:td`, `td` resolves to `~/.bun/bin/td`.

## Testing without touching your machine

Point td at a throwaway home before you try changes by hand. td resolves every
path from these variables, and with the keyfile backend gsettings writes to a
file in the sandbox instead of your dconf database:

```sh
sandbox=$(mktemp -d)
mkdir -p "$sandbox/home" "$sandbox/run" && chmod 700 "$sandbox/run"
env -u DISPLAY -u WAYLAND_DISPLAY \
  HOME="$sandbox/home" \
  XDG_CONFIG_HOME="$sandbox/home/.config" \
  XDG_STATE_HOME="$sandbox/home/.local/state" \
  XDG_DATA_HOME="$sandbox/home/.local/share" \
  XDG_CACHE_HOME="$sandbox/home/.cache" \
  XDG_RUNTIME_DIR="$sandbox/run" \
  GSETTINGS_BACKEND=keyfile \
  td --no-open --port 0
```

The `dconf` command ignores `GSETTINGS_BACKEND`, which is why td never calls
it. Unsetting `DISPLAY` and `WAYLAND_DISPLAY` keeps td from opening a browser.
On macOS, also set `TMPDIR="$sandbox/run"` so the instance file stays in the
sandbox. The unit, integration and e2e tests use the same setup.

On Windows (PowerShell), replace the profile folders and the Documents
folder; `TD_DOCUMENTS_DIR` (an absolute path) stands in for Documents, which
td otherwise asks Windows for:

```powershell
$sandbox = Join-Path $env:TEMP "td-sandbox-$(Get-Random)"
$roaming = "$sandbox\home\AppData\Roaming"; $local = "$sandbox\home\AppData\Local"
New-Item -ItemType Directory -Force "$sandbox\home\Documents", $roaming, $local | Out-Null
$env:USERPROFILE = "$sandbox\home"; $env:HOME = "$sandbox\home"
$env:APPDATA = $roaming; $env:LOCALAPPDATA = $local
$env:TD_DOCUMENTS_DIR = "$sandbox\home\Documents"
td --no-open --port 0
```

Run it in a new PowerShell window, so the changed variables end with it.

## Maintainer notes

The package is `"private": true`, and the CI `release` job publishes only
`dev-toolchain`.

td's lint, unit tests, build and e2e tests run in the `checks` job with the
rest of the workspace, together with the zsh install they need. td shares
libraries with `dev-toolchain`, and CI covers every project, so `release`
depends on them: a failing td test, or a failed zsh install, holds back a
`dev-toolchain` publish.

Only the td packaging and runtime checks sit outside the release gate. The
`td` job packs the package (artifact `td-package`). `td-node-compat` runs
`td --version`, a health check, and a shutdown check on Node 22.13 and 24:
with an authenticated activity stream open, SIGTERM must stop td promptly
(exit 143) and remove its instance file. `td-smoke` runs the tarball with
`npx`. `release` does not need these three jobs.

Publishing td is a separate change that needs the maintainer's go-ahead:

1. Remove `"private": true` from `apps/term-dashboard/package.json`.
2. Add the `td-package` tarball to the `release` job, next to the
   `dev-toolchain` one, with its own "already on npm" check and tag.
3. Publish the first version once (a new package has no trusted publisher
   yet).
4. Configure trusted publishing for `dev-term-dashboard` on npmjs.com.
