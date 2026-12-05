---
phase: 10
title: "Docs site and guides"
status: completed
priority: P2
effort: "8h"
dependencies: [7, 9]
---

# Phase 10: Docs site and guides

## Goal
The docs site, READMEs and agent guide describe dev-toolchain on Linux, macOS and Windows, with per-OS guides, generated per-OS availability, and working redirects from the old `/ubuntu/*` URLs.

## Files
- Move: `website/src/content/docs/ubuntu/*.mdx` into shared pages plus per-OS pages:
  - `website/src/content/docs/{index.mdx, how-it-works.mdx, usage.mdx, troubleshooting.mdx}` (shared, with OS tabs via Starlight `<Tabs syncKey="os">`).
  - `website/src/content/docs/{linux,macos,windows}/{prerequisites,quick-start}.mdx`.
  - Generated `website/src/content/docs/toolchains/<id>.md`, with a per-OS availability table from `list --json` `platforms`.
- Modify: `website/scripts/gen-toolchains.ts`, `render-toolchains.ts` (+test): run the CLI from `binary/`, and render platforms and per-choice platforms.
- Modify: `website/astro.config.mjs`: sidebar, site title "dev-toolchain", and `redirects` for each old `/ubuntu/...` path.
- Modify: `binary/apps/dev-toolchain/README.md` (requirements per OS, Windows elevated-terminal note, `npx dev-toolchain`), `binary/apps/term-dashboard/README.md`, `linux/README.md`, `AGENTS.md` (layout table, commands from `binary/`, the Runner and installers architecture, the updated invariants: `psQuote` alongside `shQuote`, markers byte-identical on Linux, ≤3 add-ons, per-OS installers, how to add a toolchain per OS), and `CLAUDE.md` (run Nx from `binary/`).
- Modify: `.github/workflows/docs.yml` paths (`binary/apps/dev-toolchain/**`, `binary/libs/**`, `binary/bun.lock`, ...).

## Steps
1. Restructure the content and add redirects. `starlight-links-validator` must pass.
2. Update the generator and renderer with tests.
3. Rewrite the guides from the real `--help` and `list --json` output on each OS. Install examples keep `--dry-run`.
4. Update the AGENTS.md "Adding a toolchain" section: metadata + one installer per OS + specs (bash `-n` / PowerShell parse) + the README row.

## Verification
- `cd website && bun install && bun test && bun run check && bun run build`.
- Every old `/ubuntu/*` URL in the built site redirects (check `dist/` for the redirect pages).
- `grep -rn "ubuntu/" AGENTS.md CLAUDE.md website/src` shows only redirect sources.

## Risks
- Docs drift from `--help`. Guides quote the generated output, and the gen script runs in `prebuild`.
- The Cloudflare Pages project and domain (`linux-toolkits-docs`) keep their names unless the maintainer renames them outside the repo.

## Red-team amendments
These amendments come from `reports/red-team-review.md`. Where they conflict with the text above, they win.

- The generator runs `list --json` (never filtered by platform, see phase 7), so docs built on Linux CI include the macOS and Windows availability.

## Implementation notes
- Pages: `overview`, `usage`, `how-it-works`, `troubleshooting` (shared, with OS tabs where behaviour differs), `{linux,macos,windows}/{prerequisites,quick-start}`, and the generated `/toolchains/<id>/` pages with a Platforms line and "(X only)" markers on options and choices. Redirects cover every old `/ubuntu/...` URL, including the 13 toolchain pages.
- Verified: `bun test` (31), `bun run check` (0 errors) and `bun run build` (26 pages, all internal links valid), with the redirect pages present in the build output.
- td's README is updated with the td phase (8).
