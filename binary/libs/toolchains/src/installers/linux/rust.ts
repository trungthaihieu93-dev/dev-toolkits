import { aptInstall, shQuote } from '@dev-toolchain/core';
import { choiceList, choiceString } from '../../options';
import type { Installer } from '../../types';
import { hasAptProbe, tryAddon } from '../shared';

/** rustc needs a system linker; the rest covers common -sys crates. */
const BUILD_DEPS = [
  'build-essential',
  'pkg-config',
  'libssl-dev',
  'curl',
  'ca-certificates',
];

/** Linux installer of `rust`; metadata and options in toolchains/rust.ts. */
export const rustLinux: Installer = {
  async install(ic, choices) {
    const toolchain = shQuote(choiceString(choices, 'toolchain'));
    const components = choiceList(choices, 'components');
    const addons = choiceList(choices, 'addons');

    if (hasAptProbe(ic)) {
      await ic.runner.asRoot(aptInstall(BUILD_DEPS), 'rust: build deps');
    } else {
      ic.warn('rust: no apt: make sure a C linker (gcc/cc) is installed');
    }

    ic.logger.log('Installing Rust via rustup');
    const script = [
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
