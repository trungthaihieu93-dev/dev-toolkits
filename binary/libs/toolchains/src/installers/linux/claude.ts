import type { Installer } from '../../types';

/** No options: native installer, latest release, as the target user. */
/** Linux installer of `claude`; metadata and options in toolchains/claude.ts. */
export const claudeLinux: Installer = {
  async install(ic) {
    ic.logger.log('Installing Claude Code (native installer, latest)');
    await ic.runner.asUser(
      'curl -fsSL https://claude.ai/install.sh | bash; claude --version',
      'claude: native installer',
    );
  },
};
