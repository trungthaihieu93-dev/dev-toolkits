import type { Installer } from '../../types';
import { androidLinux } from './android';
import { bunToolsLinux } from './bun-tools';
import { claudeLinux } from './claude';
import { cppLinux } from './cpp';
import { dockerLinux } from './docker';
import { flutterLinux } from './flutter';
import { goLinux } from './go';
import { javaLinux } from './java';
import { jenvLinux } from './jenv';
import { nvmBunLinux } from './nvm-bun';
import { pyenvLinux } from './pyenv';
import { pythonLinux } from './python';
import { rustLinux } from './rust';

/** Linux installers by toolchain id. */
export const linuxInstallers: Readonly<Record<string, Installer>> = {
  'nvm-bun': nvmBunLinux,
  'bun-tools': bunToolsLinux,
  go: goLinux,
  rust: rustLinux,
  python: pythonLinux,
  pyenv: pyenvLinux,
  java: javaLinux,
  jenv: jenvLinux,
  flutter: flutterLinux,
  android: androidLinux,
  cpp: cppLinux,
  docker: dockerLinux,
  claude: claudeLinux,
};
