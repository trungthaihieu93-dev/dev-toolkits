import {
  applyWindowsTerminalEdits,
  MAX_WT_EDITS,
  readWindowsTerminal,
  WINDOWS_TERMINAL_FILE_IDS,
  type JsonValue,
  type SavePreview,
  type SaveResult,
  type WindowsTerminalAppearanceKey,
  type WindowsTerminalEdit,
  type WindowsTerminalFileId,
  type WindowsTerminalFileRef,
  type WindowsTerminalSaveRequest,
  type WindowsTerminalTarget,
  type WindowsTerminalView,
} from '@dev-toolchain/term-config';
import { badRequest, notFound, unprocessable } from '../errors';
import type { FileSnapshot, FileStore } from '../files/file-store';
import { previewWrite } from '../files/preview';

export const WINDOWS_TERMINAL_LABELS: Record<WindowsTerminalFileId, string> = {
  'windows-terminal': 'Windows Terminal',
  'windows-terminal-preview': 'Windows Terminal Preview',
  'windows-terminal-unpackaged': 'Windows Terminal (unpackaged)',
};

/**
 * Windows Terminal's `settings.json` (stable, Preview and unpackaged
 * installs). Only appearance keys of `profiles.defaults` and
 * `profiles.list[]`, and `schemes`, are edited; the JSONC codec keeps
 * comments and every other byte. A save goes through FileStore: the mtime
 * check (409 when Windows Terminal rewrote the file meanwhile), a JSONC
 * parse of the candidate, a backup and a rename retried while the file is
 * held open.
 */
export class WindowsTerminalService {
  constructor(private readonly files: FileStore) {}

  async refs(): Promise<WindowsTerminalFileRef[]> {
    const out: WindowsTerminalFileRef[] = [];
    for (const id of WINDOWS_TERMINAL_FILE_IDS) {
      const ref = await this.files.ref(id);
      out.push({ ...ref, id, label: WINDOWS_TERMINAL_LABELS[id] });
    }
    return out;
  }

  async view(id: WindowsTerminalFileId): Promise<WindowsTerminalView> {
    const snap = await this.files.read(id);
    const base: WindowsTerminalView = {
      fileId: id,
      label: WINDOWS_TERMINAL_LABELS[id],
      path: snap.path,
      exists: snap.exists,
      mtimeMs: snap.mtimeMs,
      defaultsSupported: true,
      defaults: {},
      profiles: [],
      schemes: [],
    };
    if (snap.readOnly !== undefined) base.readOnly = snap.readOnly;
    if (!snap.exists) return base;
    const doc = readWindowsTerminal(snap.content);
    if (!doc.ok) return { ...base, parseError: doc.error };
    return { ...base, ...doc.value };
  }

  private async plan(
    id: WindowsTerminalFileId,
    edits: WindowsTerminalEdit[],
  ): Promise<{ snap: FileSnapshot; candidate: string }> {
    const snap = await this.files.read(id);
    if (!snap.exists) {
      throw unprocessable(
        `${snap.path} does not exist yet; start ${WINDOWS_TERMINAL_LABELS[id]} once so it writes its settings`,
      );
    }
    if (snap.readOnly !== undefined) throw unprocessable(snap.readOnly);
    const result = applyWindowsTerminalEdits(snap.content, edits);
    if (!result.ok) {
      if (result.kind === 'invalid') throw badRequest(result.error);
      if (result.kind === 'notFound') throw notFound(result.error);
      throw unprocessable(result.error);
    }
    return { snap, candidate: result.value };
  }

  async preview(
    id: WindowsTerminalFileId,
    edits: WindowsTerminalEdit[],
  ): Promise<SavePreview> {
    const { snap, candidate } = await this.plan(id, edits);
    return previewWrite(this.files, id, candidate, snap);
  }

  async save(
    id: WindowsTerminalFileId,
    req: WindowsTerminalSaveRequest,
  ): Promise<SaveResult> {
    const { candidate } = await this.plan(id, req.edits);
    return this.files.write(id, candidate, { baseMtimeMs: req.baseMtimeMs });
  }
}

// ---------------------------------------------------------------------------
// Request shape checks (value rules live in term-config)

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Appearance values are scalars; anything else is refused before validation. */
const isScalar = (v: unknown): v is JsonValue =>
  v === null ||
  typeof v === 'boolean' ||
  typeof v === 'string' ||
  (typeof v === 'number' && Number.isFinite(v));

function target(v: unknown): WindowsTerminalTarget {
  if (isObj(v) && v['kind'] === 'defaults') return { kind: 'defaults' };
  if (isObj(v) && v['kind'] === 'profile' && typeof v['guid'] === 'string') {
    return { kind: 'profile', guid: v['guid'] };
  }
  throw badRequest(
    'target must be { kind: "defaults" } or { kind: "profile", guid }',
  );
}

/** Shape-check a preview/save body; keys and values are checked by term-config. */
export function parseWindowsTerminalSaveRequest(
  body: unknown,
  requireMtime: boolean,
): WindowsTerminalSaveRequest {
  if (!isObj(body) || !Array.isArray(body['edits'])) {
    throw badRequest('expected { edits, baseMtimeMs }');
  }
  if (body['edits'].length === 0 || body['edits'].length > MAX_WT_EDITS) {
    throw badRequest(`edits must hold 1-${MAX_WT_EDITS} entries`);
  }
  const edits = body['edits'].map((e): WindowsTerminalEdit => {
    if (!isObj(e)) throw badRequest('every edit must be an object');
    switch (e['op']) {
      case 'set':
        if (typeof e['key'] !== 'string' || !isScalar(e['value'])) {
          throw badRequest('a set edit needs a key and a scalar value');
        }
        // The key is checked against the allowlist by term-config.
        return {
          op: 'set',
          target: target(e['target']),
          key: e['key'] as WindowsTerminalAppearanceKey,
          value: e['value'],
        };
      case 'unset':
        if (typeof e['key'] !== 'string')
          throw badRequest('an unset edit needs a key');
        return {
          op: 'unset',
          target: target(e['target']),
          key: e['key'] as WindowsTerminalAppearanceKey,
        };
      case 'setScheme': {
        const colors = e['colors'] ?? {};
        if (
          typeof e['name'] !== 'string' ||
          !isObj(colors) ||
          !Object.values(colors).every((c) => typeof c === 'string')
        ) {
          throw badRequest('a setScheme edit needs a name and colors');
        }
        return {
          op: 'setScheme',
          name: e['name'],
          colors: colors as Record<string, string>,
        };
      }
      case 'removeScheme':
        if (typeof e['name'] !== 'string') {
          throw badRequest('a removeScheme edit needs a name');
        }
        return { op: 'removeScheme', name: e['name'] };
      default:
        throw badRequest(`unknown edit op ${JSON.stringify(e['op'])}`);
    }
  });
  const base = body['baseMtimeMs'];
  if (base === undefined && !requireMtime) return { edits, baseMtimeMs: null };
  if (base !== null && (typeof base !== 'number' || !Number.isFinite(base))) {
    throw badRequest('baseMtimeMs must be a number or null');
  }
  return { edits, baseMtimeMs: base };
}
