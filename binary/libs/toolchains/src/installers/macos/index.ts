import type { Installer } from '../../types';
import { androidMacos } from './android';
import { bunToolsMacos } from './bun-tools';
import { claudeMacos } from './claude';
import { cppMacos } from './cpp';
import { dockerMacos } from './docker';
import { flutterMacos } from './flutter';
import { goMacos } from './go';
import { javaMacos } from './java';
import { jenvMacos } from './jenv';
import { nvmBunMacos } from './nvm-bun';
import { pyenvMacos } from './pyenv';
import { pythonMacos } from './python';
import { rustMacos } from './rust';

export {
  ensureBrewScript,
  prepareMacos,
  XCODE_CLT_CHECK,
  type MacosPrepareStep,
} from './brew';

/** macOS installers by toolchain id. */
export const macosInstallers: Readonly<Record<string, Installer>> = {
  'nvm-bun': nvmBunMacos,
  'bun-tools': bunToolsMacos,
  go: goMacos,
  rust: rustMacos,
  python: pythonMacos,
  pyenv: pyenvMacos,
  java: javaMacos,
  jenv: jenvMacos,
  flutter: flutterMacos,
  android: androidMacos,
  cpp: cppMacos,
  docker: dockerMacos,
  claude: claudeMacos,
};
