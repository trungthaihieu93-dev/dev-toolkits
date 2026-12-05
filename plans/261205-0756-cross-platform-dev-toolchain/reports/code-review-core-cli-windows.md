# Code review: core, CLI, Windows installers, dnf/pacman paths

Date: 2026-12-05. Branch `feat/cross-platform-dev-toolchain` against `master`.
Paths are relative to `binary/`.

## Scope

- `libs/core/src/{platform,powershell,windows-runner,runner,context,env,packages,shell,system}.ts`
- `apps/dev-toolchain/src/{main.ts,cli/install.ts,cli/execute.ts,cli/options.ts,cli/program.ts,cli/list.ts}`
- `libs/toolchains/src/{catalog,define-toolchain,options,selection,github-release,types}.ts`
- `libs/toolchains/src/installers/windows/*.ts`
- `libs/toolchains/src/installers/linux/{packages,java,jenv,docker,python,pyenv,cpp,android,flutter,rust}.ts`
  (the dnf and pacman paths)

## Method

- Read every file in scope and compared the Linux core and CLI with `master:ubuntu/...`.
- Ran a Windows dry run (`bun apps/dev-toolchain/src/main.ts --all --defaults -y --dry-run`)
  and measured each step's script.
- Ran read-only PowerShell checks on this host:
  - The raw `HKCU\Environment\Path` holds the nvm-windows entries `%NVM_HOME%` and `%NVM_SYMLINK%`.
  - Once `NVM_HOME` is missing from the process environment, `[Environment]::GetEnvironmentVariable('Path', ...)` returns `%NVM_HOME%` unexpanded.
  - PowerShell command lookup does not expand a `%VAR%` entry in `$env:Path`. A `.cmd` in such a folder was not found.
- Ran the unit tests (`nx run-many -t test -p core toolchains dev-toolchain`). core and dev-toolchain pass. toolchains has 3 failures on this host (finding 8).

## Checked, no finding

- **Injection.** Every interpolated value in the PowerShell code goes through `psQuote`, which also doubles U+2018 to U+201B. The `*Expr` arguments are either constants or `psQuote`d values. Remote values (`$file.filename`, `$mv`, `$v`, `$jdk.link`) only reach the script through double-quoted interpolation or arguments, and are never parsed again. The Gradle version is checked against a regex, and Maven's `$mv` against `^3\.\d+\.\d+$`. On Linux, the dnf/pacman Java, Docker and jenv scripts quote everything with `shQuote`, and every option value is checked against its choices (`options.ts:41-67`).
- **`needsAdmin` against `asRoot`.** Only `cpp`, `docker` and `nvm-bun` call `asRoot` on Windows, and all three return `needsAdmin: () => true`. `WindowsRunner.asRoot` refuses when `ctx.isRoot` is false. `elevationError` runs before the confirmation and before `prepareSystem`. A dry run warns instead of refusing.
- **apt output.** The Linux snapshot files for android, claude, cpp, docker, flutter, java and jenv are byte-identical to master's. `prepareSystem` on apt keeps master's wrapping:
  - `apt-get update failed (...)` for the first step;
  - the base-package step's error is passed on unchanged.
  The apt branches of python and rust also match master.
- **`addUserPath`.**
  - It reads the value with `DoNotExpandEnvironmentNames` and writes it back as `ExpandString`, so existing `%VAR%` entries are kept.
  - It expands only the new entry for the current session.
  - It broadcasts the change with `WM_SETTINGCHANGE`.
- **Hash checks.**
  - `installZip`: `[string]$null` becomes `''`, and `-not $expected` then throws.
  - `installGithubBinaryWindows`: it throws when no hash is found.
  - rustup-init: an empty `$expected` does not equal the hash, so the check throws.
  - All three fail closed.
- **`-EncodedCommand` length.** The largest Windows step is 3.3k characters (`go: download + install`), or about 4.2k with the prelude, which is about 11k of base64. That is far below the 32,767-character command-line limit.
- **Exit codes and platform filtering** in `program.ts` and `options.ts`: usage errors exit 2, a cancelled prompt exits 130, and the `install` and `--all` flows only offer toolchains for the current platform.

## Findings

### 1. BLOCKER: `Update-SessionPath` cannot use user PATH entries whose variable was created earlier in the same run. nvm-bun fails on a fresh Windows machine, and the Maven and Gradle add-ons fail.

- **Where:**
  - `libs/core/src/powershell.ts:42-45` (`Update-SessionPath`)
  - `libs/toolchains/src/installers/windows/nvm-bun.ts:19-20` and `:75-88`
  - `libs/toolchains/src/installers/windows/java.ts:19-27`, `:42`, `:55`
- **Cause:**
  - Every step is a new `powershell.exe`. Its environment is the CLI's start-up environment (`WindowsRunner` -> `sanitizeEnv(process.env)`).
  - `Update-SessionPath` reads PATH with `[Environment]::GetEnvironmentVariable('Path','User'|'Machine')`, which expands `REG_EXPAND_SZ` values with the process environment. A variable created by an earlier step therefore stays unexpanded, as `%NVM_HOME%` or `%JAVA_HOME%`.
  - Windows and PowerShell do not expand `%VAR%` entries in `$env:Path` when they look up a command. Both checks above confirm this on this host.
- **Scenario A (nvm-bun):**
  1. On a machine without nvm-windows, `nvm-bun: nvm-windows` installs nvm-windows. Its installer writes `%NVM_HOME%;%NVM_SYMLINK%` into the PATH (confirmed in this host's registry).
  2. The next step, `nvm-bun: node`, starts a new process without `NVM_HOME`, so the prelude puts the literal `%NVM_HOME%` into `$env:Path`.
  3. `NVM_ENV` then sets `$env:NVM_HOME`, but PATH is not rebuilt.
  4. `Invoke-Native nvm install $v` throws `CommandNotFoundException`, and nvm-bun is reported as failed.
  5. Its add-ons (`npm`/`corepack` behind `%NVM_SYMLINK%`) would fail the same way.

  It works only on a second run from a new terminal, which is why a developer machine does not show the problem.
- **Scenario B (Java):**
  1. On a machine without `JAVA_HOME`, `set default JDK 21` writes the user variable `JAVA_HOME` and adds `%JAVA_HOME%\bin` to the user PATH.
  2. `install Maven` then runs in a new process without `JAVA_HOME` and without java on PATH.
  3. `Invoke-Native mvn -version` fails ("JAVA_HOME environment variable is not defined correctly").
  4. `gradle --version` fails the same way.
  5. Both add-ons end as warnings, although the files were installed.
- **Fix:** In `Update-SessionPath`, copy user and machine variables that the process does not have yet into the session first. Then read the `Path` values with `DoNotExpandEnvironmentNames` and expand each entry with `[Environment]::ExpandEnvironmentVariables`. With that change, `NVM_ENV` and the java `$env:JAVA_HOME` lines are no longer needed. Add a Windows test that creates a throwaway variable and a `%VAR%` PATH entry under a test key, and checks that a new prelude process finds a command there.

### 2. MAJOR: a failed winget install is only a warning, so a toolchain can be reported "ok" without its main package

- **Where:**
  - `libs/core/src/packages.ts:70-71` (`wingetInstall`)
  - `libs/toolchains/src/installers/windows/docker.ts:87-94`
  - `windows/cpp.ts:105-112`
  - `windows/system.ts` (Git)
- **Cause:** A non-zero exit code other than the two "nothing to do" codes runs `Write-Warning 'skipped: <id>'`. The step still exits 0. The warning is a PowerShell warning, not `ic.warn`, so it does not appear in the end-of-run summary.
- **Scenario:**
  1. `dev-toolchain docker -y` runs in an elevated terminal.
  2. winget fails for `Docker.DockerDesktop` (network error, installer error or "no applicable installer").
  3. The step prints a yellow line, nothing checks for `docker` afterwards, and the summary shows `ok: docker`.
  4. The same happens to CMake, Ninja, meson and ccache in `cpp` when `clang` is not selected (`clang --version` is the only check), and to Git in the prepare step.
- **Fix:** Pass a "required" flag so that a failed required package throws. Alternatively, follow each main package with a check such as `Get-Command docker` (or the Docker Desktop install folder), `cmake`, `ninja`, `meson` and `git`. Keep the per-package warning only for packages that are truly optional.

### 3. MAJOR (Linux regression): any CPU other than amd64/arm64 stops the whole CLI

- **Where:**
  - `libs/core/src/platform.ts:101`
  - `libs/core/src/system.ts:105-117` (`arch` throws)
  - `apps/dev-toolchain/src/cli/program.ts:74-80`
- **Before:** On master, `arch()` was called only lazily, by the docker add-ons and golangci-lint (`git grep "arch()" master`).
- **Now:** `detectPlatform()` runs before anything else and throws `unsupported architecture: armv7l`.
- **Scenario:** On Raspberry Pi OS 32-bit (armv7l), or on ppc64le or s390x, `dev-toolchain --only python,cpp,java -y` worked with apt on master. It now prints "unsupported architecture: armv7l" and exits 1. The plan and README do not record this restriction.
- **Fix:** Make `Platform.arch` optional, or keep it and throw only in the installers that need a CPU-specific download. Otherwise, document the restriction and treat it as a deliberate breaking change.

### 4. MAJOR: on Windows ARM64, Python is looked for in the x64 folder

- **Where:** `libs/toolchains/src/installers/windows/python.ts:14-15` and `:29`.
- **Cause:** `$py` is fixed to `%LOCALAPPDATA%\Programs\Python\Python314\python.exe`. The python.org per-user installer for ARM64 installs into `Python314-arm64`. `detectPlatform` accepts arm64 Windows.
- **Scenario:** On an ARM64 Windows machine, the winget install succeeds, `Test-Path` fails, and the step throws `python.exe not found after the winget install`. The python toolchain fails, and so does the `pipx` step.
- **Fix:** Find the interpreter with `py -3.14 -c "import sys; print(sys.executable)"`, or from the `InstallPath` value under `HKCU\Software\Python\PythonCore\3.14`, or look in both folders.

### 5. MINOR: `installZip` deletes the old folder before the move, and the move fails when TEMP is on another drive

- **Where:** `libs/toolchains/src/installers/windows/ps.ts:46` and `:68-70`.
- **Cause:** The archive is unpacked under `[IO.Path]::GetTempPath()`. `$dest` is removed, and then `Move-Item` moves the unpacked folder to `%LOCALAPPDATA%\Programs\...`. In Windows PowerShell 5.1, `Move-Item` of a directory across volumes fails ("Source and destination path must have identical roots").
- **Scenario 1:** A user has `TEMP=D:\Temp`. Rerunning `go` or `java` deletes `%LOCALAPPDATA%\Programs\Go`, and the move then fails. The machine ends up with no Go at all, where before it had a working one.
- **Scenario 2:** A rerun while a Gradle daemon holds files in the JDK folder. `Remove-Item` fails halfway and leaves a partly deleted JDK.
- **Fix:**
  - Unpack into a temp folder next to `$dest`, on the same volume, for example `"$dest.new-<guid>"`.
  - Rename the old folder out of the way instead of deleting it.
  - Move the new folder into place.
  - Delete the old folder only afterwards, and put it back if the move fails.

### 6. MINOR: the check that the elevated terminal belongs to the signed-in user lets the run continue when its probe fails

- **Where:**
  - `libs/core/src/context.ts:101-109` (`IDENTITY_SCRIPT`)
  - `libs/core/src/context.ts:170-179`
- **Cause:** `IDENTITY_SCRIPT` has no `$ErrorActionPreference = 'Stop'`. A failed `Get-CimInstance` or `Invoke-CimMethod GetOwner` leaves `$owner = ''`. `interactiveUser` is then undefined, and the over-the-shoulder refusal is skipped.
- **Scenario:** The WMI repository is broken, or explorer.exe is restarting. In that state, a standard user elevates with an IT admin's credentials. The run passes the check, and every user-scope install lands in the admin's profile without any error.
- **Fix:** Return a third state, "unknown", when the CIM query throws. When the process is elevated and the state is unknown, refuse, or at least warn and ask for confirmation. Only "no explorer in this session" (SSH, Server Core) should continue without a warning.

### 7. MINOR (dnf, pacman): a JRE folder counts as an installed JDK

- **Where:** `libs/toolchains/src/installers/linux/java.ts:87-88`, `:126`, `:164`.
- **Cause:** `jdk_dir` only checks that `/usr/lib/jvm/java-$v-openjdk*` exists. Fedora's `java-$v-openjdk-headless` and Arch's `jre$v-openjdk-headless` create the same folder as the JDK package.
- **Scenario:**
  1. On Fedora, `java-17-openjdk-headless` is already installed (another package pulled it in), and `dnf install java-17-openjdk-devel` fails (for example because of a mirror error).
  2. The Temurin fallback fails too.
  3. `jdk_dir 17` still succeeds, so no "JDK 17 not installed" warning is printed, and the run reports java as ok without a `javac`.
  4. On Arch, `archlinux-java set java-17-openjdk` then selects a JRE.
- **Fix:** In `jdk_dir`, require `[ -x "$d/bin/javac" ]`. In the pacman default step, check `bin/javac` as well.

### 8. MINOR: the Linux sdkmanager specs fail on a Windows host instead of being skipped

- **Where:** `libs/toolchains/src/installers/linux/android.spec.ts:20-24` and `:201`.
- **Cause:** The `hasBash` check only runs `bash -c true`. On this host the `bash` found has no `yes`, `sort -V` or `mapfile` support (or is the WSL launcher), so the fake-sdkmanager tests exit with status 127.
- **Result:** `toolchains:test` fails on this Windows host: 3 failed, 302 passed. This does not match the statement that the tests pass here.
- **Fix:** Gate these tests on `process.platform !== 'win32'`, or probe for the tools the scripts actually use.

### 9. MINOR (dnf): the Temurin repo lookup can wait on the terminal

- **Where:** `libs/toolchains/src/installers/linux/java.ts:115`.
- **Cause:** `repo=$(sed -n '...' $(rpm -ql adoptium-temurin-java-repository | grep '\.repo$') | head -n1)`. If `grep` matches nothing (the package was rebuilt without a `.repo` file, or `rpm -ql` failed), `sed` gets no file argument and reads standard input. Standard input is the user's terminal, which the runner inherits, so the root step hangs. Even without a hang, an empty `$repo` gives `--enablerepo=""`.
- **Fix:** Store the file in a variable first and skip the step when it is empty: `f=$(rpm -ql ... | grep -m1 '\.repo$') && [ -n "$f" ] && repo=$(sed -n ... "$f" | head -n1)`. Also pass `</dev/null` to `sed`.

## Recommended order

1. Finding 1: fix `Update-SessionPath` and add a test for it. This blocks Windows nvm-bun on first use.
2. Finding 2: make required winget packages fail the step.
3. Finding 3: decide whether to support armv7l and the other CPUs on Linux. This changes CLI behaviour that master had.
4. Finding 4: find the Python interpreter on ARM64.
5. Findings 5-9.

## Unresolved questions

- Was refusing CPUs other than amd64/arm64 on Linux intended (finding 3)? Neither the plan nor the README mentions it.
- Does `nvm install` in nvm-windows 1.2.x exit with a non-zero code when it fails? If it does not, `Invoke-Native` cannot detect a failed Node install even after finding 1 is fixed. I did not verify this.

## Resolution (7a9dc07)

All 9 findings were fixed, each with a regression test:
- Blocker: `Update-SessionPath` reloads user and machine variables and expands `%VAR%` entries. A real PowerShell test checks the expansion.
- winget failures now fail the step after every package was tried (real PowerShell test with a stubbed `winget`).
- On Linux an unknown CPU is `other`. Downloads use `knownArch()`, and macOS and Windows still refuse unknown CPUs.
- Python on ARM64 uses `Python314-arm64`.
- `installZip` stages a copy next to the target and swaps it in with renames.
- The identity probe fails closed when the terminal is elevated.
- `jdk_dir` requires `bin/javac`, and the Temurin repo lookup is guarded.
- The Android sdkmanager specs are skipped on Windows.

Open: whether nvm-windows' `nvm install` exits non-zero on failure is unverified. The step still ends with `Invoke-Native node --version`, which fails if no Node is active.
