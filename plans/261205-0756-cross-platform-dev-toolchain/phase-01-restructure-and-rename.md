---
phase: 1
title: "Restructure and rename"
status: pending
priority: P1
effort: "8h"
dependencies: []
---

# Phase 1: Restructure and rename

## Goal
Move the Nx workspace to `binary/`, keep the Linux legacy in `linux/`, and rename linux-toolchain to dev-toolchain everywhere, with no change in behaviour.

## Context
- The Nx workspace currently lives in `ubuntu/`: `apps/linux-toolchain`, `apps/term-dashboard`, `apps/term-dashboard-web`, `libs/{core,toolchains,term-config}`, plus `install-toolchains.sh`.
- Paths that reference `ubuntu/`: `.github/workflows/ci.yml`, `.github/workflows/docs.yml`, `.codex/config.toml`, `opencode.json`, `website/astro.config.mjs`, `website/scripts/gen-toolchains.ts`, `website/scripts/render-toolchains*.ts`, and both apps' `package.json` (`repository.directory`). `AGENTS.md` and `CLAUDE.md` also reference it.
- `ci.yml` triggers `push` on `main`, but the default branch is `master`. Fix that in phase 9, not here.

## Files
- Move: `ubuntu/install-toolchains.sh` → `linux/install-toolchains.sh`. Add `linux/README.md`, which says it is the legacy reference and points to `binary/`.
- Move: everything else under `ubuntu/` → `binary/` (`git mv`, so history is kept).
- Rename: `binary/apps/linux-toolchain` → `binary/apps/dev-toolchain`. Nx project name `dev-toolchain`, npm `dev-toolchain`, bin `dev-toolchain`.
- Rename libs: `@linux-toolchain/core|toolchains|term-config` → `@dev-toolchain/*` (`tsconfig.base.json` paths, every import, each lib's `package.json`/`project.json`).
- Modify: `binary/apps/term-dashboard/package.json`: name `dev-term-dashboard`, bin stays `td`, still `"private": true`.
- Modify: workspace `package.json` scripts (`dev`, `dev:td`, `link:td`, `e2e`), the e2e specs that name the bundle or bin, and the dist path `dist/apps/dev-toolchain/`.
- Modify: `.github/workflows/*.yml`, `.codex/config.toml` (`bun run --cwd binary nx mcp .`), `opencode.json`, `.claude/settings.json` (sandbox daemon paths, if they name `ubuntu`), `website/**` (paths only; the docs content moves in phase 10), `AGENTS.md`, `CLAUDE.md`, and the READMEs.
- Keep: the existing `/ubuntu/` URLs in docs content until phase 10.

## Steps
1. `git mv ubuntu binary` and `git mv binary/install-toolchains.sh linux/`. Update the ShellCheck step path in CI.
2. Rename the app folder and Nx project. Run `bun --bun nx show projects` to confirm the names.
3. Rename the lib scope with a codemod (search and replace `@linux-toolchain/` → `@dev-toolchain/`). Re-run `bun install` to refresh `bun.lock`.
4. Rename user-visible strings: the commander `.name('dev-toolchain')`, help examples, usage hints (`run dev-toolchain --help`), and the `package.json` description ("Interactive installer for developer toolchains on Linux, macOS and Windows" is fine now, but keep `os: ["linux"]` until phase 7).
5. Update every path reference listed above. Grep for `ubuntu/`, `linux-toolchain` and `linux-term-dashboard` across the repo, excluding `plans/` and `node_modules`. The only intentional leftovers are `linux/` and the docs `/ubuntu/` URLs.
6. Run the checks.

## Verification
- `cd binary && bun install --frozen-lockfile` fails only because the lockfile changed; then `bun install` and commit the lockfile.
- `cd binary && bun run lint && bun run test && bun run build && bun run e2e && bun run format:check`.
- `bun run dev -- --all --defaults -y --dry-run` output matches the pre-move output byte for byte, apart from the program name. Diff the saved outputs.
- `grep -rn "linux-toolchain\|ubuntu/" --exclude-dir={node_modules,plans,.git}` shows only the intentional leftovers.
- The snapshot files (`__snapshots__`) do not change.

## Risks
- A large diff hides mistakes. Keep the moves (`git mv`) and the content edits in separate commits.
- Nx daemon and cache paths. Run `bun --bun nx reset` after the move.

## Red-team amendments
These amendments come from `reports/red-team-review.md`. Where they conflict with the text above, they win.

- Set `"private": true` on `binary/apps/dev-toolchain/package.json` in this phase. A new package name is "not on npm", so without this the release job would publish an unfinished `dev-toolchain` as soon as the trigger is fixed. It stays private until phase 9's maintainer-approved first release.
- Set `repository.url` in both apps to `git+https://github.com/trungthaihieu93-dev/dev-toolkits.git` (the real remote), with `directory` set to `binary/apps/...`. `--provenance` checks this field.
- Replace the td build step `rm -rf ... && cp -R ...` (`apps/term-dashboard/project.json:65`) with a small Node/Bun script (`fs.rm` + `fs.cp`), so the build works on Windows.
