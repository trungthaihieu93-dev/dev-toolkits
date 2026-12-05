import { knownArch } from '@dev-toolchain/core';
import { wingetInstall } from '@dev-toolchain/core';
import {
  installGithubBinaryWindows,
  latestRelease,
} from '../../github-release';
import { choiceList } from '../../options';
import type { InstallContext, Installer } from '../../types';
import { tryAddon } from '../shared';

interface AddonSpec {
  repo: string;
  /** Pinned tag used when the GitHub API cannot be reached (same as Linux). */
  fallback: string;
  /** Release asset, checksum file and, for zips, the binary inside. */
  assets(
    version: string,
    cpu: 'amd64' | 'arm64',
  ): { asset: string; checksums: string; innerPath?: string };
}

/** Windows asset names checked against each project's latest release (lazydocker v0.25.2, dive v0.13.1, hadolint v2.15.1). */
const ADDONS: Record<string, AddonSpec> = {
  lazydocker: {
    repo: 'jesseduffield/lazydocker',
    fallback: 'v0.25.2',
    assets: (v, cpu) => ({
      asset: `lazydocker_${v}_Windows_${cpu === 'arm64' ? 'arm64' : 'x86_64'}.zip`,
      checksums: 'checksums.txt',
      innerPath: 'lazydocker.exe',
    }),
  },
  dive: {
    repo: 'wagoodman/dive',
    fallback: 'v0.13.1',
    assets: (v, cpu) => ({
      asset: `dive_${v}_windows_${cpu}.zip`,
      checksums: `dive_${v}_checksums.txt`,
      innerPath: 'dive.exe',
    }),
  },
  hadolint: {
    repo: 'hadolint/hadolint',
    fallback: 'v2.15.1',
    assets: (_v, cpu) => {
      if (cpu !== 'amd64')
        throw new Error('hadolint has no Windows build for this CPU');
      return {
        asset: 'hadolint-windows-x86_64.exe',
        checksums: 'checksums.sha256',
      };
    },
  },
};

async function installAddon(ic: InstallContext, name: string): Promise<void> {
  const spec = ADDONS[name];
  if (!spec) throw new Error(`unknown add-on: ${name}`);
  const tag = await latestRelease(spec.repo, spec.fallback, ic.fetch, {
    onWarn: (message) => ic.warn(`docker: ${message}`),
  });
  const { asset, checksums, innerPath } = spec.assets(
    tag.replace(/^v/, ''),
    knownArch(ic.platform),
  );
  const base = `https://github.com/${spec.repo}/releases/download/${tag}`;
  await ic.runner.asUser(
    installGithubBinaryWindows({
      url: `${base}/${asset}`,
      sha256Url: `${base}/${checksums}`,
      binName: `${name}.exe`,
      archive: innerPath ? 'zip' : 'raw',
      innerPath,
    }),
    `docker: ${name}`,
  );
}

/**
 * Windows installer of `docker`: Docker Desktop (machine-wide, so admin),
 * which runs the engine in WSL 2. The add-ons are per-user release binaries.
 */
export const dockerWindows: Installer = {
  needsAdmin: () => true,
  async install(ic, choices) {
    const addons = choiceList(choices, 'addons');
    ic.logger.log('Installing Docker Desktop');
    await ic.runner.asRoot(
      [
        wingetInstall([{ id: 'Docker.DockerDesktop', scope: 'machine' }]),
        "if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) { Write-Warning 'Docker Desktop needs WSL 2: run wsl --install, then restart' }",
        "Write-Output 'Start Docker Desktop once to finish its setup; docker is available in new terminals.'",
      ].join('\n'),
      'docker: Docker Desktop',
    );
    for (const name of addons) {
      await tryAddon(ic, `docker add-on ${name}`, () => installAddon(ic, name));
    }
  },
};
