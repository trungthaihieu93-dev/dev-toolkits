/** Package identifier, used to verify the library is bundled into the CLI. */
export const toolchainsName = '@dev-toolchain/toolchains';

export * from './types';
export * from './catalog';
export * from './define-toolchain';
export * from './options';
export * from './selection';
export * from './github-release';
export * from './install-context';
export { testPlatforms } from './testing/platforms';
export { LICENSE_ERROR } from './installers/linux/android';
