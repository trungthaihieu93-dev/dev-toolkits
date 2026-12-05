import { rename } from 'node:fs/promises';

/** Waits between attempts; the last failure is thrown. */
export const RENAME_BACKOFF_MS = [20, 50, 100, 200, 400] as const;

const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * `rename(from, to)`, replacing `to`. On Windows a rename fails with EPERM,
 * EBUSY or EACCES while another program (an editor, Windows Terminal, a
 * virus scanner) has the target open, so it is retried with backoff there.
 * Elsewhere it is a single atomic rename.
 */
export async function renameReplacing(
  from: string,
  to: string,
  platform: NodeJS.Platform = process.platform,
  wait: (ms: number) => Promise<unknown> = sleep,
  doRename: (from: string, to: string) => Promise<void> = rename,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await doRename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      const delay = RENAME_BACKOFF_MS[attempt];
      if (platform !== 'win32' || !RETRYABLE.has(code) || delay === undefined) {
        throw error;
      }
      await wait(delay);
    }
  }
}
