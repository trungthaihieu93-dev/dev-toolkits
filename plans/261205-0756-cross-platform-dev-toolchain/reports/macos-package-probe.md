# macOS package probe (2026-12-05)

Homebrew names for the macOS installers, checked against the public Homebrew
API because no Mac was available locally:
`https://formulae.brew.sh/api/formula/<name>.json` and
`https://formulae.brew.sh/api/cask/<name>.json` (HTTP 200 = exists). Aliases
have no API page; they were checked in homebrew-core's `Aliases/` folder.
Phase 9's macOS smoke job confirms the names with real installs.

## Formulae used (all HTTP 200)

| Installer | Formulae |
|---|---|
| go | `go` (1.27.4), add-on `golangci-lint` |
| python | `pipx`; `python` is an alias (see below) |
| pyenv | `pyenv`, `openssl@3`, `readline`, `sqlite`, `xz`, `zlib`, `tcl-tk` (9.1), `libb2`, `zstd`, `pkgconf`; add-on `pyenv-virtualenv` |
| java | `openjdk@17`, `openjdk@21`, `openjdk@25` (all keg-only), `maven`, `gradle` |
| jenv | `jenv` |
| flutter | `cocoapods` |
| android | `openjdk@17` |
| cpp | `gcc`, `gdb` (Intel only), `llvm` (keg-only), `lld`, `cmake`, `ninja`, `meson`, `make`, `pkgconf`, `autoconf`, `automake`, `libtool`, `bison`, `flex`, `ccache`, add-on `cppcheck` |
| docker | add-ons `lazydocker`, `dive`, `hadolint` |

## Casks

| Name | Result | Used |
|---|---|---|
| `docker` | 404 | no: renamed; `docker-desktop` lists `docker` in `old_tokens` |
| `docker-desktop` | 200 (4.101.0, needs macOS 14 or newer) | yes |
| `temurin@17`, `temurin@21`, `temurin@25`, `temurin` | 200 (`.pkg` installers) | no, see the Java decision |

## Aliases

- `python` and `python3` resolve to `python@3.15` (`Aliases/python`,
  `Aliases/python3`); `python@3.13` and `python@3.14` also exist. The
  installer uses `brew install python`, so it follows Homebrew's current
  Python. Unversioned `python`/`pip` live in
  `$HOMEBREW_PREFIX/opt/python/libexec/bin` (from the `python@3.14` caveats).
  The `opt/python` alias link is `[UNVERIFIED]`; the profile line checks
  that the directory exists, so it does nothing if the link is missing.
- `pkg-config` resolves to `pkgconf`; the installers use `pkgconf`.

## Not used

- `valgrind`: Linux only (`requirements: linux`), so it is dropped from the
  macOS cpp list.
- `tcl-tk@8`: deprecated. The pyenv wiki still lists it for Pythons older
  than 3.13; the installer uses `tcl-tk` (9), which the offered choices
  (the three newest 3.x minors) all support.
- `gdb` on Apple Silicon: bottles exist, but gdb cannot debug native arm64
  processes on macOS, so it is installed only on Intel Macs.
- `uv`: the formula exists, but uv uses Astral's installer as on Linux.

## Java decision

Formulae, not Temurin casks. The `openjdk@N` formulae install without sudo
as the user, and their caveats give the one root step:
`sudo ln -sfn $HOMEBREW_PREFIX/opt/openjdk@21/libexec/openjdk.jdk /Library/Java/JavaVirtualMachines/openjdk-21.jdk`.
The casks are `.pkg` installers that run `sudo installer` from inside brew,
which hides the elevation inside a user step. The root step only looks at
`/opt/homebrew/opt` and `/usr/local/opt` and never runs brew.

## Other downloads

- `https://dl.google.com/android/repository/commandlinetools-mac-11076708_latest.zip`:
  HTTP 200 (the pinned fallback zip; same build as the Linux fallback).
- `https://developer.android.com/studio` returned no `commandlinetools-*`
  links to curl from this host, so the fallback may be used more often than
  on Linux. The lookup warns when it falls back.
- `https://claude.ai/install.sh`: 200. `https://bun.sh/install`: 302 to the
  install script.
