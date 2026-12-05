---
phase: 4
title: "Linux distros: dnf and pacman"
status: completed
priority: P2
effort: "12h"
dependencies: [3]
---

# Phase 4: Linux distros (dnf and pacman)

## Goal
Make every Linux installer work on Fedora/RHEL (dnf) and Arch (pacman) as well as on Debian/Ubuntu (apt), without changing apt output.

## File ownership
Only `binary/libs/toolchains/src/installers/linux/**`. Phase 3's `Choice.platforms` cannot express a dnf- or pacman-only difference, so any choice that exists only for some managers is rejected at install time with a clear message and documented in the toolchain description. Do not edit `toolchains/*.ts` in parallel with phases 5 and 6.

## Per-toolchain work
| id | dnf | pacman |
|---|---|---|
| nvm-bun, bun-tools, claude, rust (rustup), flutter, android | only the prerequisite packages change (`curl`, `git`, `unzip`, `xz`, `gcc`, ...) | same |
| go | unchanged (tarball) | unchanged |
| python | `python3 python3-pip pipx` (python3 venv is built in) | `python python-pip python-pipx` |
| pyenv | the build deps listed by the pyenv wiki for Fedora | the Arch build deps (`base-devel openssl zlib xz tk`) |
| java | `java-N-openjdk-devel`; Maven `maven`; JDK path `/usr/lib/jvm` | `jdkN-openjdk`; `maven`; `archlinux-java` |
| jenv | unchanged (it scans `/usr/lib/jvm`) | unchanged |
| cpp | `gcc gcc-c++ clang lld gdb cmake ninja-build make ccache` | `gcc clang lld gdb cmake ninja make ccache` |
| docker | Docker's Fedora/RHEL repo (`dnf config-manager addrepo`, `docker-ce ...`) | `docker docker-buildx docker-compose` + `systemctl enable --now docker` |

Package names are `[UNVERIFIED]` until they are probed in `fedora:latest` and `archlinux:latest` containers (step 1).

## Steps
1. Probe the package names in containers (`docker run --rm fedora:latest dnf info <pkg>`, `archlinux:latest pacman -Si <pkg>`). Record the results in `plans/261205-0756-cross-platform-dev-toolchain/reports/linux-package-probe.md`.
2. Replace `aptInstall(...)` calls with `pkgInstall(ic.platform.pm, pkgFor(...))` in each installer. The apt branch keeps the exact same text, so the snapshots stay unchanged.
3. Make `prepareSystem`'s base packages per manager. `prepareSystem` itself is CLI-owned, so export a `basePackages(pm)` helper from `installers/linux/index.ts` for phase 7.
4. Add `<id>.dnf` and `<id>.pacman` dry-run snapshot tests. Every script passes `bash -n`.

## Verification
- `cd binary && bun --bun nx test toolchains`. The apt snapshots are unchanged, and the new dnf and pacman snapshots are reviewed.
- A real install in `fedora:latest` and `archlinux:latest` containers for `go cpp python` (automated in phase 9).

## Risks
- RHEL clones without EPEL lack some packages (`pipx`, `ccache`). The per-package fallback turns them into warnings, and the docs list EPEL as a prerequisite.
- Arch is rolling, so a package can be renamed. The smoke job catches that.

## Red-team amendments
These amendments come from `reports/red-team-review.md`. Where they conflict with the text above, they win.

- **jenv on Arch.** The JDKs live in `/usr/lib/jvm/java-21-openjdk` (no suffix), so the glob in `jenv.ts:20` (`java-*-openjdk-*`) misses them. Widen it to `java-*-openjdk*` and assert it in the pacman spec. Use `archlinux-java` instead of `update-alternatives`.
- **dnf4 vs dnf5.** `config-manager --add-repo` (dnf4) and `config-manager addrepo --from-repofile=` (dnf5) differ, so detect with `dnf --version`. Docker's repo path differs per distro: `/linux/fedora/` for Fedora and `/linux/rhel/` for RHEL and its clones (`ID`/`ID_LIKE`).
<!-- Updated: Validation Session 1 - full upgrade accepted, labelled in the review and needs -y or a confirmation -->
- **pacman database.** Arch doesn't support partial upgrades, so `prepareSystem` runs `pacman -Syu --noconfirm` once. It is listed in the review as a full system upgrade, and installers then use `pacman -S --needed`.

## Implementation notes
- Package names were probed against Fedora mdapi and the Arch package search (no local containers); see `reports/linux-package-probe.md`. Fedora ships only its newest OpenJDKs, so other versions come from Eclipse Temurin through `adoptium-temurin-java-repository` with `--enablerepo` (the repo id is read from the package's `.repo` file).
- File ownership changed slightly from the plan: `libs/core/src/shell.ts` gained `profileHookFiles(pm)` (Fedora hooks `/etc/bashrc` and `/etc/zshrc`), and the apt-only helpers `requireApt`/`hasAptProbe` were removed from `installers/shared.ts`.
- `prepareLinux(pm)` and `BASE_PACKAGES` live in `installers/linux/packages.ts` for phase 7.
- Verified in WSL (Ubuntu 26.04): all tests pass, including `bash -n` on every dnf and pacman script, and the apt dry-run is byte-identical. Real Fedora and Arch installs are left to the phase 9 container smoke jobs.
