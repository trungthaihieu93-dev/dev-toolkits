import { shQuote } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { tryAddon } from '../shared';
import { XCODE_CLT_CHECK } from './brew';

/**
 * macOS installer of `rust`: rustup as the user, as on Linux. The linker
 * comes from the Xcode Command Line Tools, checked first. Metadata and
 * options in toolchains/rust.ts.
 */
export const rustMacos: Installer = {
  async install(ic, choices) {
    const toolchain = shQuote(choiceString(choices, 'toolchain'));
    const components = choiceList(choices, 'components');
    const addons = choiceList(choices, 'addons');

    ic.logger.log('Installing Rust via rustup');
    const script = [
      XCODE_CLT_CHECK,
      'if command -v rustup >/dev/null; then',
      '  rustup self update || true',
      `  rustup update ${toolchain}`,
      'else',
      `  curl --proto '=https' --tlsv1.2 -fsSL https://sh.rustup.rs | sh -s -- -y --profile default --default-toolchain ${toolchain}`,
      'fi',
      '. "$HOME/.cargo/env"',
      `rustup default ${toolchain}`,
    ];
    if (components.length > 0)
      script.push(`rustup component add ${components.map(shQuote).join(' ')}`);
    script.push('rustc --version; cargo --version');
    await ic.runner.asUser(script.join('\n'), 'rust: rustup');

    for (const name of addons) {
      await tryAddon(ic, `rust: add-on ${name}`, () =>
        ic.runner.asUser(
          `cargo install --locked ${shQuote(name)}`,
          `rust: ${name}`,
        ),
      );
    }
  },
};
