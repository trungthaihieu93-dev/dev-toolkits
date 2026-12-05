import { execFile } from 'node:child_process';
import type { TextSink } from './start';

/**
 * The program that opens a URL in the default browser, as argv (no shell):
 * `xdg-open` on Linux, `open` on macOS, and the URL protocol handler on
 * Windows (`cmd /c start` would parse the URL as a command line).
 */
export function browserArgv(
  url: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (platform === 'darwin') return ['open', url];
  if (platform === 'win32') {
    return ['rundll32.exe', 'url.dll,FileProtocolHandler', url];
  }
  return ['xdg-open', url];
}

/**
 * Open `url` in the default browser. Failures are reported, never fatal:
 * the URL is already printed.
 */
export function openBrowser(url: string, err: TextSink): void {
  const [cmd, ...args] = browserArgv(url);
  try {
    const child = execFile(cmd, args, { timeout: 15_000 }, (error) => {
      if (error) {
        err.write(
          `td: could not open a browser (${error.message}); open the URL above\n`,
        );
      }
    });
    child.unref();
  } catch (error) {
    err.write(
      `td: could not open a browser (${error instanceof Error ? error.message : String(error)})\n`,
    );
  }
}
