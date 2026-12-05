import type { Hono } from 'hono';
import type {
  PowerShellFileView,
  SavePreview,
  SaveResult,
} from '@dev-toolchain/term-config';
import { MAX_FILE_BYTES } from '../../files/file-store';
import {
  parsePowerShellModel,
  type PowerShellService,
} from '../../shell/powershell-service';
import {
  mtimeField,
  objectBody,
  powershellFileIdOf,
  stringField,
} from './http';

const BASE = '/api/powershell';

/**
 * Windows PowerShell 5.1 and PowerShell 7 profiles:
 * - `GET files/:fileId` → `PowerShellFileView`
 * - `POST config/{preview|save}` (`PowerShellConfigSaveRequest`) → `SavePreview` / `SaveResult`
 * - `POST raw/{preview|save}` (`PowerShellRawSaveRequest`) → `SavePreview` / `SaveResult`
 */
export function powershellRoutes(app: Hono, ps: PowerShellService): void {
  app.get(`${BASE}/files/:fileId`, async (c) =>
    c.json<PowerShellFileView>(
      await ps.fileView(powershellFileIdOf(c.req.param('fileId'))),
    ),
  );

  app.post(`${BASE}/config/preview`, async (c) => {
    const body = await objectBody(c);
    return c.json<SavePreview>(
      await ps.previewConfig(
        powershellFileIdOf(body['fileId']),
        parsePowerShellModel(body['model']),
      ),
    );
  });
  app.post(`${BASE}/config/save`, async (c) => {
    const body = await objectBody(c);
    return c.json<SaveResult>(
      await ps.saveConfig(
        powershellFileIdOf(body['fileId']),
        parsePowerShellModel(body['model']),
        mtimeField(body),
      ),
    );
  });

  app.post(`${BASE}/raw/preview`, async (c) => {
    const body = await objectBody(c);
    return c.json<SavePreview>(
      await ps.previewRaw(
        powershellFileIdOf(body['fileId']),
        stringField(body, 'content', MAX_FILE_BYTES),
      ),
    );
  });
  app.post(`${BASE}/raw/save`, async (c) => {
    const body = await objectBody(c);
    return c.json<SaveResult>(
      await ps.saveRaw(
        powershellFileIdOf(body['fileId']),
        stringField(body, 'content', MAX_FILE_BYTES),
        mtimeField(body),
      ),
    );
  });
}
