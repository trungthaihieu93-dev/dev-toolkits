---
title: "dev-toolchain: cross-platform toolchain installer for Linux, macOS and Windows"
description: "Rename linux-toolchain to dev-toolchain, move the Nx workspace from ubuntu/ to binary/, and make the CLI install the same toolchain catalog natively on Linux (apt, dnf, pacman), macOS (Homebrew) and Windows (winget + PowerShell), with td cross-platform too."
status: in-progress
priority: P1
effort: 120h
branch: plan/cross-platform-dev-toolchain
tags: [feature, refactor, cli, infra, docs, cross-platform]
blockedBy: []
blocks: []
created: 2026-12-05
---

# dev-toolchain: cross-platform toolchain installer

## Overview
Rename `linux-toolchain` to `dev-toolchain`, move the Nx workspace from `ubuntu/` to `binary/`, and make the CLI install the same toolchain catalog natively on Linux (apt, dnf, pacman), macOS (Homebrew) and Windows (winget + PowerShell). `td` becomes cross-platform as well. The Runner contract (`asRoot`/`asUser`) stays, and each OS gets its own runner and its own per-toolchain installer files. Toolchain ids, option keys and the Linux markers stay byte-identical, so machines that the old CLI or `install-toolchains.sh` configured are still recognised.

## Intake decisions
| Decision | Choice | Source |
|---|---|---|
| Windows support | Native PowerShell 5.1-compatible scripts, winget as the package manager | user |
| Windows elevation | Prefer user scope (`winget --scope user`, per-user installers); steps that need admin are detected up front and require an elevated terminal | user |
| Naming | Everything becomes dev-toolchain: npm `dev-toolchain` (bin `dev-toolchain`), libs `@dev-toolchain/*`, td npm `dev-term-dashboard` (bin `td`). Both names were free on npm (probed 2026-12-05) | user, probe |
| Layout | `ubuntu/` splits in two: `linux/` keeps the Linux-only legacy (`install-toolchains.sh`), and `binary/` is the Nx workspace (all apps and libs) | user |
| Gaps | A per-OS support matrix: toolchains and add-ons declare platforms, unsupported ones are hidden or rejected, and the closest native equivalent is used | user |
| Linux distros | apt (Debian/Ubuntu), dnf (Fedora/RHEL), pacman (Arch) | user |
| td | Cross-platform. Ghostty on Linux and macOS, Windows Terminal on Windows, Ptyxis/GNOME Terminal stay Linux-only. The Windows PTY is a pipe-backed PowerShell (no ConPTY), so zero dependencies are kept | user |
| CI | macOS and Windows jobs: unit tests, dry-run, real-install smoke | user |
| Docs | Per-OS guides, with redirects from the old `/ubuntu/*` URLs | user |
| Scope mode | HOLD (no `--yagni`) | rule |

## Support matrix (summary; authority in [phase 3](./phase-03-package-managers-and-toolchain-contract.md))
All 13 toolchain ids keep working on Linux. On macOS all 13 are supported (Docker means Docker Desktop). On Windows 12 are supported: `jenv` has no Windows port and is rejected there. Add-ons with no native equivalent are hidden per OS.

## Phases
| Phase | Name | Status |
|---|---|---|
| 1 | [Restructure and rename](./phase-01-restructure-and-rename.md) | Completed |
| 2 | [Platform core and runners](./phase-02-platform-core-and-runners.md) | Completed |
| 3 | [Package managers and toolchain contract](./phase-03-package-managers-and-toolchain-contract.md) | Completed |
| 4 | [Linux distros: dnf and pacman](./phase-04-linux-distros-dnf-pacman.md) | Completed |
| 5 | [macOS Homebrew installers](./phase-05-macos-homebrew-installers.md) | Completed |
| 6 | [Windows winget installers](./phase-06-windows-winget-installers.md) | Completed |
| 7 | [CLI integration](./phase-07-cli-integration.md) | Completed |
| 8 | [td cross-platform](./phase-08-td-cross-platform.md) | Completed |
| 9 | [CI matrix and release](./phase-09-ci-matrix-and-release.md) | In progress |
| 10 | [Docs site and guides](./phase-10-docs-site-and-guides.md) | Completed |

Dependencies: 1 → 2 → 3 → {4, 5, 6 in parallel; their file ownership is disjoint} → 7 → 9 → 10. Phase 8 depends on 2 and can run in parallel with 3–7.

## Acceptance criteria
- `npx dev-toolchain --all --defaults -y --dry-run` prints valid scripts on Linux (apt, dnf, pacman), macOS and Windows. Every bash script passes `bash -n` and every PowerShell script passes the PowerShell parser (checked in unit tests).
- Real-install smoke tests pass in CI on ubuntu:24.04, fedora, archlinux, macos-latest and windows-latest.
- `list --json` reports `platforms` for each toolchain and add-on. The docs site generates per-OS availability from it.
- Linux behaviour of every existing toolchain is unchanged on apt: the snapshot diffs show only intentional changes.
- `td` starts, edits shell config and opens a terminal on all three OSes, and keeps its security invariants (127.0.0.1, token, Host/Origin, peer-owner check that fails closed).
- `bun run lint && bun run test && bun run build && bun run e2e && bun run format:check` pass from `binary/`. The website `bun test && bun run check && bun run build` pass.

## Rollout
One PR per phase (or per phase group) into `master`. The first npm publish of `dev-toolchain` happens only with the maintainer's go-ahead (see AGENTS.md "Release"). The old `linux-toolchain` package is deprecated on npm by the maintainer after that.

## Red Team Review
One reviewer covered four lenses: assumptions, failure modes, scope and sequencing, and security. It reported 15 findings (2 blockers, 13 major), all accepted. The full report is in [reports/red-team-review.md](./reports/red-team-review.md). The fixes are recorded as "Red-team amendments" at the end of each phase file. The key claims were spot-checked against the source: `android.ts:85` uses `mapfile`, `github-release.ts:125` uses `sha256sum`, `jenv.ts:20` uses the glob `java-*-openjdk-*`, `peer-uid.ts:103-112` matches both ends of the connection, and `term-dashboard/project.json:65` uses `rm -rf`/`cp -R`.
- Blocker: the macOS/Windows peer-owner check could fail open. Fixed by full-connection matching, opaque uid/SID identity, and no per-port cache (phase 8).
- Blocker: the first push to master could publish an unfinished `dev-toolchain`. Fixed by `private: true` until the maintainer's first publish, and by fixing every `main` reference (phases 1 and 9).

## Validation Log
### Session 1 (2026-12-05)
| Question | Decision |
|---|---|
| Canonical branch | `master`: CI trigger, `nx-set-shas` and release point at master (phase 9) |
| Arch full upgrade | `pacman -Syu --noconfirm` once, labelled as a full system upgrade in the review; it needs `-y` or a confirmation (phase 4) |
| Old npm package | The maintainer runs `npm deprecate linux-toolchain "renamed to dev-toolchain"` after the first `dev-toolchain` publish (phase 9) |
| Docs URL | Keep `linux-toolkits-docs.pages.dev`; only the content and title change (phase 10) |

Verification: 6 code claims checked against the source and confirmed (listed above). Package ids are tagged `[UNVERIFIED]` and are probed in phases 4–6 through `probe-packages.yml` before use. Consistency sweep: the phase dependencies (1→2→3→{4,5,6}→7→9→10, with 8 after 2), the needsAdmin ownership (contract in phase 3, values in phase 6, check in phase 7) and the `list --json` contract (phases 7 and 10) agree.
