import type { Hono } from 'hono';
import type {
  SavePreview,
  SaveResult,
  WindowsTerminalView,
} from '@dev-toolchain/term-config';
import {
  parseWindowsTerminalSaveRequest,
  type WindowsTerminalService,
} from '../../windows-terminal/windows-terminal-service';
import { jsonBody, windowsTerminalParam } from './http';

const BASE = '/api/windows-terminal/:fileId';

/**
 * Windows Terminal `settings.json` (`:fileId` is one of the three installs):
 * - `GET` → `WindowsTerminalView`
 * - `POST preview` (`WindowsTerminalSaveRequest`) → `SavePreview`
 * - `POST save` (`WindowsTerminalSaveRequest`) → `SaveResult`
 */
export function windowsTerminalRoutes(
  app: Hono,
  wt: WindowsTerminalService,
): void {
  app.get(BASE, async (c) =>
    c.json<WindowsTerminalView>(await wt.view(windowsTerminalParam(c))),
  );
  app.post(`${BASE}/preview`, async (c) => {
    const id = windowsTerminalParam(c);
    const req = parseWindowsTerminalSaveRequest(await jsonBody(c), false);
    return c.json<SavePreview>(await wt.preview(id, req.edits));
  });
  app.post(`${BASE}/save`, async (c) => {
    const id = windowsTerminalParam(c);
    const req = parseWindowsTerminalSaveRequest(await jsonBody(c), true);
    return c.json<SaveResult>(await wt.save(id, req));
  });
}
