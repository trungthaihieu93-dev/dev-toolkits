import type { Installer } from '../../types';
import { runRemoteScript } from './ps';

/** Windows installer of `claude`; metadata in toolchains/claude.ts. */
export const claudeWindows: Installer = {
  async install(ic) {
    ic.logger.log('Installing Claude Code (native installer, latest)');
    await ic.runner.asUser(
      [
        runRemoteScript('https://claude.ai/install.ps1'),
        'Update-SessionPath',
        'Invoke-Native claude --version',
      ].join('\n'),
      'claude: native installer',
    );
  },
};
