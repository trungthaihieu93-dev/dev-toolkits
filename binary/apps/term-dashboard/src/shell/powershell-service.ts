import {
  analyzePowerShellFile,
  applyPowerShellModel,
  findBlock,
  MAIN_BLOCK,
  POWERSHELL_FILE_IDS,
  PSREADLINE_BELL_STYLES,
  PSREADLINE_EDIT_MODES,
  PSREADLINE_PREDICTION_SOURCES,
  type PowerShellBlockModel,
  type PowerShellFileId,
  type PowerShellFileView,
  type PowerShellInfo,
  type PSReadLineOptions,
  type SavePreview,
  type SaveResult,
} from '@dev-toolchain/term-config';
import { badRequest } from '../errors';
import { compareBackupTimestamps, type FileStore } from '../files/file-store';
import { previewWrite } from '../files/preview';
import { findExecutable, type Env } from '../system/environment';

export const POWERSHELL_LABELS: Record<PowerShellFileId, string> = {
  powershell_profile: 'Windows PowerShell 5.1',
  pwsh_profile: 'PowerShell 7',
};

const BINARIES: Record<PowerShellFileId, string> = {
  powershell_profile: 'powershell.exe',
  pwsh_profile: 'pwsh.exe',
};

/**
 * The PowerShell profiles (`CurrentUserAllHosts`) of Windows PowerShell 5.1
 * and PowerShell 7: Config mode edits the `# >>> term-dashboard >>>` block,
 * Raw mode the whole file. Writes go through FileStore, which parses the
 * candidate with the edition's own PowerShell parser.
 */
export class PowerShellService {
  constructor(
    private readonly files: FileStore,
    private readonly env: Env,
  ) {}

  /** Both profiles; empty when the Documents folder is unknown. */
  async info(): Promise<PowerShellInfo[]> {
    const out: PowerShellInfo[] = [];
    for (const fileId of POWERSHELL_FILE_IDS) {
      let ref;
      try {
        ref = await this.files.ref(fileId);
      } catch {
        return [];
      }
      let managedBlock = false;
      try {
        const snap = await this.files.read(fileId);
        const found = findBlock(
          snap.content.replace(/\r\n/g, '\n'),
          MAIN_BLOCK,
        );
        managedBlock = found.ok && found.value !== null;
      } catch {
        // Unreadable file: the profile page reports it.
      }
      const binary = await findExecutable(BINARIES[fileId], this.env);
      const newest = (await this.files.listBackups(fileId))
        .map((b) => b.ts)
        .sort(compareBackupTimestamps)
        .pop();
      out.push({
        fileId,
        label: POWERSHELL_LABELS[fileId],
        installed: binary !== null,
        binary,
        path: ref.path,
        exists: ref.exists,
        managedBlock,
        lastBackup: newest ?? null,
      });
    }
    return out;
  }

  async fileView(fileId: PowerShellFileId): Promise<PowerShellFileView> {
    const snap = await this.files.read(fileId);
    const analysis = analyzePowerShellFile(snap.content);
    const view: PowerShellFileView = {
      fileId,
      label: POWERSHELL_LABELS[fileId],
      path: snap.path,
      exists: snap.exists,
      content: snap.content,
      mtimeMs: snap.mtimeMs,
      block: analysis.block,
      model: analysis.model,
    };
    if (analysis.modelError !== undefined) {
      view.modelError = analysis.modelError;
    }
    if (snap.readOnly !== undefined) view.readOnly = snap.readOnly;
    return view;
  }

  private async render(fileId: PowerShellFileId, model: PowerShellBlockModel) {
    const snap = await this.files.read(fileId);
    const result = applyPowerShellModel(snap.content, model);
    if (!result.ok) {
      throw badRequest('invalid PowerShell config', result.error);
    }
    // A new profile gets a byte order mark: Windows PowerShell 5.1 reads a
    // file without one in the ANSI code page.
    const candidate =
      snap.exists || result.value === ''
        ? result.value
        : `\uFEFF${result.value}`;
    return { snap, candidate };
  }

  async previewConfig(
    fileId: PowerShellFileId,
    model: PowerShellBlockModel,
  ): Promise<SavePreview> {
    const { snap, candidate } = await this.render(fileId, model);
    return previewWrite(this.files, fileId, candidate, snap);
  }

  /** The mtime check in FileStore keeps the rendered text equal to the preview. */
  async saveConfig(
    fileId: PowerShellFileId,
    model: PowerShellBlockModel,
    baseMtimeMs: number | null,
  ): Promise<SaveResult> {
    const { candidate } = await this.render(fileId, model);
    return this.files.write(fileId, candidate, { baseMtimeMs });
  }

  previewRaw(fileId: PowerShellFileId, content: string): Promise<SavePreview> {
    return previewWrite(this.files, fileId, content);
  }

  saveRaw(
    fileId: PowerShellFileId,
    content: string,
    baseMtimeMs: number | null,
  ): Promise<SaveResult> {
    return this.files.write(fileId, content, { baseMtimeMs });
  }
}

// ---------------------------------------------------------------------------
// Request shape checks (content rules live in term-config's validatePowerShellModel)

const MAX_ITEMS = 2000;
const MAX_TEXT = 8192;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= MAX_TEXT;

function pairs<K extends string>(
  v: unknown,
  what: string,
  second: K,
): ({ name: string } & Record<K, string>)[] {
  if (!Array.isArray(v) || v.length > MAX_ITEMS) {
    throw badRequest(`${what} must be a list`);
  }
  return v.map((item) => {
    if (!isObj(item) || !isText(item['name']) || !isText(item[second])) {
      throw badRequest(`every entry of ${what} needs name and ${second}`);
    }
    return { name: item['name'], [second]: item[second] } as {
      name: string;
    } & Record<K, string>;
  });
}

function oneOf<T extends string>(
  v: unknown,
  what: string,
  allowed: readonly T[],
): T | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || !allowed.includes(v as T)) {
    throw badRequest(`${what} must be one of ${allowed.join(', ')}`);
  }
  return v as T;
}

/** Shape-check a `PowerShellBlockModel` from a request body. */
export function parsePowerShellModel(value: unknown): PowerShellBlockModel {
  if (!isObj(value)) throw badRequest('model must be an object');
  const rl = value['psReadLine'] ?? {};
  if (!isObj(rl)) throw badRequest('model.psReadLine must be an object');
  const psReadLine: PSReadLineOptions = {};
  const editMode = oneOf(
    rl['editMode'],
    'psReadLine.editMode',
    PSREADLINE_EDIT_MODES,
  );
  const prediction = oneOf(
    rl['predictionSource'],
    'psReadLine.predictionSource',
    PSREADLINE_PREDICTION_SOURCES,
  );
  const bell = oneOf(
    rl['bellStyle'],
    'psReadLine.bellStyle',
    PSREADLINE_BELL_STYLES,
  );
  if (editMode) psReadLine.editMode = editMode;
  if (prediction) psReadLine.predictionSource = prediction;
  if (bell) psReadLine.bellStyle = bell;
  const noDup = rl['historyNoDuplicates'];
  if (noDup !== undefined && noDup !== null) {
    if (typeof noDup !== 'boolean') {
      throw badRequest('psReadLine.historyNoDuplicates must be true or false');
    }
    psReadLine.historyNoDuplicates = noDup;
  }
  const model: PowerShellBlockModel = {
    aliases: pairs(value['aliases'], 'aliases', 'command'),
    env: pairs(value['env'], 'env', 'value'),
    psReadLine,
  };
  const prompt = value['prompt'];
  if (prompt !== undefined && prompt !== null) {
    if (!isText(prompt)) throw badRequest('prompt must be a string');
    model.prompt = prompt;
  }
  const extra = value['extra'];
  if (extra !== undefined) {
    if (
      !Array.isArray(extra) ||
      extra.length > MAX_ITEMS ||
      !extra.every(isText)
    ) {
      throw badRequest('extra must be a list of strings');
    }
    model.extra = extra;
  }
  return model;
}
