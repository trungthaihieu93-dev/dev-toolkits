---
phase: 9
title: "CI matrix and release"
status: in-progress
priority: P1
effort: "8h"
dependencies: [7, 8]
---

# Phase 9: CI matrix and release

## Goal
CI proves `dev-toolchain` and `td` on Linux (apt, dnf, pacman), macOS and Windows, and the release job publishes `dev-toolchain` from the default branch.

## Findings to fix
- `ci.yml` triggers `push` on `main`, but the repository's default branch is `master`. The release job therefore never runs on merge. Align the trigger and the release condition with `master`, and confirm with the maintainer which branch is canonical.
- AGENTS.md names the repository `trungthaihieu93-dev/linux-toolkits`, but the remote is `trungthaihieu93-dev/dev-toolkits`. The npm trusted publisher must match the real repository.

## Files
- Modify: `.github/workflows/ci.yml`:
  - Paths `binary/**`, `linux/**`.
  - `checks` (ubuntu) stays the primary lint, test, build, e2e and format job. Add `pwsh` parse checks (already present on ubuntu runners).
  - A new `os-matrix` job on `macos-latest` and `windows-latest`: `bun install --frozen-lockfile`, `bun run test`, `bun run e2e` (dry-run on the host OS).
  - `node-compat`: add `macos-latest` and `windows-latest` to the Node 22.13/24 matrix for `--help`, `list --json` and the dry-run.
  - `smoke`: a matrix of `ubuntu:24.04`, `fedora:latest` and `archlinux:latest` containers (root + `--user tester`, `go cpp python`); a `macos-latest` job (`go python`, real brew); a `windows-latest` job (`go python`, winget user scope; `docker` dry-run only).
  - `release`: package name `dev-toolchain`, tag `dev-toolchain@X.Y.Z`, triggered from the default branch.
  - td job: build and pack `dev-term-dashboard` (still private).
- Create: `.github/workflows/probe-packages.yml` (`workflow_dispatch` only), which runs `brew info` and `winget show` for every id the phase 5 and 6 installers use, and fails on a missing id. Phases 5 and 6 use it for their probes, and it can be rerun before a release.
- Modify: `binary/apps/dev-toolchain/package.json`: version `0.2.0` (the first `dev-toolchain` release). The version bump needs the maintainer's go-ahead.

## Steps
1. Make the trigger and branch fix in its own commit.
2. Add the matrix jobs, keeping run time in check: unit tests run on every OS, and real smoke tests run only on `push` to the default branch and on `workflow_dispatch` (plus PRs that touch `installers/**`).
3. Add the probe workflow.
4. Update the release job naming and tag.

## Verification
- A PR run is green on all jobs. Push-only jobs are verified with `workflow_dispatch` on the branch.
- `gh run view` shows macOS and Windows jobs that actually installed Go (`go version` asserted).

## Risks
- Real installs on hosted macOS/Windows runners are slow and can be flaky. Retry once at job level, and keep the smoke scope to two toolchains.
- Hosted runners already have Go and Python, so assert on the installed path (brew prefix, `%LOCALAPPDATA%`), not only on the version.

## Red-team amendments
These amendments come from `reports/red-team-review.md`. Where they conflict with the text above, they win.

- **Canonical branch is `master`** (validation session 1).
- **Deprecate the old package:** after the first `dev-toolchain` publish, the maintainer runs `npm deprecate linux-toolchain "renamed to dev-toolchain"` (validation session 1).
- **Release guard (blocker fix).** The release job skips any package with `"private": true` (set in phase 1). The first `dev-toolchain` publish is a maintainer action: remove `private`, publish with `NPM_TOKEN`, and only then configure the npm trusted publisher (it can't be configured before the package exists). Fix every `main` reference in the CI (the push trigger, the `nx-set-shas` `main-branch-name: main` at `ci.yml:74`, and the release `if:`) together with the trigger fix.
- **Windows steps** use `shell: bash` (Git Bash on runners) for the existing POSIX step scripts, or are rewritten in pwsh.
- **Non-admin Windows path.** Hosted Windows runners are elevated, so the refusal path is covered by unit tests plus a manual check on a standard account, recorded in the PR. CI covers the elevated path.

## Implementation notes
- Done in `044d65d`: master everywhere (CI and the docs deploy, which maps master to the Pages production branch `main`), `os-matrix` (macOS and Windows: lint, test, build, e2e), node-compat on three OSes, Linux smoke in ubuntu/fedora/arch containers, `smoke-desktop` (macOS and Windows real installs on master, manual runs or PRs labelled `smoke`), the private-package release guard, `probe-packages.yml`, and `.gitattributes` with LF everywhere.
- Open: the workflows have only been parsed locally (YAML), not run. The phase is complete once a GitHub Actions run on the branch is green; that needs the branch pushed.
- Not done on purpose: the version bump to 0.2.0 and removing `private` are the maintainer's first-release action (AGENTS.md "Release").
