import type { Installer } from '../../types';

/** macOS installer of `claude`: the native installer, latest release, as the user (as on Linux). */
export const claudeMacos: Installer = {
  async install(ic) {
    ic.logger.log('Installing Claude Code (native installer, latest)');
    await ic.runner.asUser(
      'curl -fsSL https://claude.ai/install.sh | bash; claude --version',
      'claude: native installer',
    );
  },
};
