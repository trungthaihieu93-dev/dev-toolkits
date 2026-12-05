# Windows package probe (2026-12-05)

winget ids and installer scopes, read from the latest manifests in
`microsoft/winget-pkgs` (`gh api repos/microsoft/winget-pkgs/contents/manifests/...`),
without touching the local winget settings.

| id | latest | scopes | used for |
|---|---|---|---|
| Git.Git | 2.56.1 | user, machine | base package (user) |
| CoreyButler.NVMforWindows | 1.2.2 | user | nvm-bun (user; `nvm use` needs admin) |
| Python.Python.3.14 | 3.14.10 | user, machine | python (user) |
| GoLang.Go | 1.27.4 | machine only | not used: go.dev zip per user instead |
| EclipseAdoptium.Temurin.{17,21,25}.JDK | | machine only | not used: Adoptium API zip per user instead |
| Microsoft.OpenJDK.{17,21} | | machine only | not used |
| Rustlang.Rustup | 1.29.3 | none (exe) | not used: rustup-init.exe + sha256 from static.rust-lang.org |
| LLVM.LLVM | 23.1.7 | none (wix) | cpp, machine |
| Kitware.CMake | 4.4.4 | machine | cpp, machine |
| Ninja-build.Ninja | 1.13.2 | none (zip) | cpp, no scope flag |
| mesonbuild.meson | 1.12.1 | machine | cpp, machine |
| Ccache.Ccache | 4.14.4 | none (zip) | cpp, no scope flag |
| Cppcheck.Cppcheck | 2.22.0 | machine | cpp add-on, machine |
| Docker.DockerDesktop | 4.101.0 | machine | docker, machine |
| Microsoft.VisualStudio.2022.BuildTools | 17.14.45 | machine | not installed; cpp and rust print the command |
| Apache.Maven, Gradle.Gradle, JesseDuffield.lazydocker | | not in winget | Maven Central zip (sha512), services.gradle.org zip (sha256), GitHub release |

GitHub release assets (latest): lazydocker `lazydocker_<v>_Windows_{x86_64,arm64}.zip` +
`checksums.txt`; dive `dive_<v>_windows_{amd64,arm64}.zip` + `dive_<v>_checksums.txt`;
hadolint `hadolint-windows-x86_64.exe` + `checksums.sha256` (no arm64 build);
golangci-lint `golangci-lint-<v>-windows-{amd64,arm64}.zip` + `-checksums.txt`.
Adoptium `https://api.adoptium.net/v3/assets/latest/<v>/hotspot?os=windows&...`
returns the zip `link` and its sha256 `checksum`; go.dev `?mode=json` lists the
Windows zips with their sha256.

Consequence: only nvm-bun (`nvm use`), cpp and docker need an elevated
terminal (`needsAdmin`); every other toolchain installs per user.
