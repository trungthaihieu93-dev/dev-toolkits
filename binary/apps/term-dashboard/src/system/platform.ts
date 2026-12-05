import { osFromNode } from '@dev-toolchain/core';
import type { TdPlatform } from '@dev-toolchain/term-config';

/** The OS td runs on; throws on one td does not support. */
export function currentPlatform(
  platform: NodeJS.Platform = process.platform,
): TdPlatform {
  const os = osFromNode(platform);
  if (!os) {
    throw new Error(`td runs on Linux, macOS and Windows, not on ${platform}`);
  }
  return os;
}
