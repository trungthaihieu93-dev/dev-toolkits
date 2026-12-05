# Linux package probe (2026-12-05)

Package names for the dnf and pacman installers, checked against the public
package indexes because no Fedora or Arch container was available locally:
Fedora `https://mdapi.fedoraproject.org/<branch>/pkg/<name>` (HTTP 200 =
packaged) and Arch `https://archlinux.org/packages/search/json/?name=<name>`.
Phase 9's container smoke jobs confirm them with real installs.

## Fedora (branches f44, f45, rawhide)

- Present: every name used by the dnf installers, including `gcc-c++`,
  `clang-tools-extra`, `ninja-build`, `pkgconf-pkg-config`, `mesa-libGLU`,
  `gtk3-devel`, `libsecret-devel`, `python-unversioned-command`, `pipx`,
  `java-25-openjdk-devel`, `java-25-openjdk-headless`, `maven`,
  `zlib-ng-compat-devel`, `adoptium-temurin-java-repository`.
- Absent on every current branch: `java-17-openjdk-devel`,
  `java-21-openjdk-devel` (Fedora ships only its newest OpenJDKs) and
  `zlib-devel` (replaced by `zlib-ng-compat-devel` since Fedora 40).
  Decision: JDKs Fedora does not package come from Eclipse Temurin through
  the `adoptium-temurin-java-repository` package and `--enablerepo`; pyenv
  uses `zlib-ng-compat-devel` (RHEL 9 users get a skipped-package warning).

## Arch

All names present: `jdk17-openjdk`, `jdk21-openjdk`, `jdk25-openjdk`,
`jre-openjdk-headless`, `maven`, `base-devel`, `clang`, `lld`, `lldb`,
`ninja`, `pkgconf`, `glu`, `gtk3`, `libsecret`, `python-pipx`, `docker`,
`docker-buildx`, `docker-compose` and the shared tools.
