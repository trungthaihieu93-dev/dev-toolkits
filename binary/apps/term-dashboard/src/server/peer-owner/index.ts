import type { TdPlatform } from '@dev-toolchain/term-config';
import type { CommandRunner } from '../../exec/command-runner';
import type { PeerOwnerProbe } from './endpoint';
import { linuxPeerOwner } from './linux';
import { macosPeerOwner } from './macos';
import { windowsPeerOwner } from './windows';

export * from './endpoint';

/**
 * The peer-owner check for `platform`: `/proc/net/tcp` on Linux (no
 * process), `lsof` on macOS and `Get-NetTCPConnection` on Windows, both
 * through `runner`. No result is cached: every connection is looked up.
 */
export function peerOwnerProbe(
  platform: TdPlatform,
  runner: CommandRunner,
): PeerOwnerProbe {
  switch (platform) {
    case 'linux':
      return linuxPeerOwner;
    case 'macos':
      return macosPeerOwner(runner);
    case 'windows':
      return windowsPeerOwner(runner);
  }
}
