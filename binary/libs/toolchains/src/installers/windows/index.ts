import type { Installer } from '../../types';
import { androidWindows } from './android';
import { bunToolsWindows } from './bun-tools';
import { claudeWindows } from './claude';
import { cppWindows } from './cpp';
import { dockerWindows } from './docker';
import { flutterWindows } from './flutter';
import { goWindows } from './go';
import { javaWindows } from './java';
import { nvmBunWindows } from './nvm-bun';
import { pyenvWindows } from './pyenv';
import { pythonWindows } from './python';
import { rustWindows } from './rust';

/** Windows installers by toolchain id; jenv has no Windows port. */
export const windowsInstallers: Readonly<Record<string, Installer>> = {
  'nvm-bun': nvmBunWindows,
  'bun-tools': bunToolsWindows,
  go: goWindows,
  rust: rustWindows,
  python: pythonWindows,
  pyenv: pyenvWindows,
  java: javaWindows,
  flutter: flutterWindows,
  android: androidWindows,
  cpp: cppWindows,
  docker: dockerWindows,
  claude: claudeWindows,
};
