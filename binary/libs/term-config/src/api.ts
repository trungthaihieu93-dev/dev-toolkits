/**
 * HTTP, SSE and WebSocket contract between the `td` server
 * (apps/term-dashboard) and its web UI (apps/term-dashboard-web).
 *
 * Conventions:
 * - Every body is JSON; errors are `ApiError` with a 4xx/5xx status:
 *   - 400 invalid input;
 *   - 401 no session;
 *   - 404 unknown id;
 *   - 409 only for "the file changed on disk since `baseMtimeMs`" (reload
 *     and retry); no other condition uses 409;
 *   - 413 body too large;
 *   - 422 the request is valid but cannot be applied: the syntax check of a
 *     save failed (`detail` holds its output), the default profile cannot be
 *     deleted, the file or backup is not UTF-8 (see `readOnly`), or a
 *     gsettings restore partly failed (`detail` lists the keys);
 *   - 503 the program or schema the route needs is not installed.
 * - Every `/api/*` call except `GET /api/health` and `POST /api/session`
 *   carries `Authorization: Bearer <SessionResponse.token>`.
 * - GVariant values travel as GVariant text (`'block'`, `uint32 80`,
 *   `['a', 'b']`), exactly as `gsettings get` prints and `gsettings set`
 *   accepts them.
 * - Timestamps are epoch milliseconds unless the field says otherwise.
 *
 * Exported names here are a stable contract: add fields compatibly, never
 * rename or remove them.
 */

// ---------------------------------------------------------------------------
// Shared identifiers

/** Operating system td runs on (the same names as `Os` in libs/core). */
export type TdPlatform = 'linux' | 'macos' | 'windows';
export const TD_PLATFORMS: readonly TdPlatform[] = [
  'linux',
  'macos',
  'windows',
];

export type ShellName = 'bash' | 'zsh';
export const SHELL_NAMES: readonly ShellName[] = ['bash', 'zsh'];

/** Terminals configured through gsettings. */
export type TerminalKind = 'ptyxis' | 'gnome-terminal';
export const TERMINAL_KINDS: readonly TerminalKind[] = [
  'ptyxis',
  'gnome-terminal',
];

/**
 * Files td may read or write. Clients name files by id, never by path; the
 * server resolves ids against the target `HOME`/`XDG_CONFIG_HOME` (and on
 * Windows `Documents` and `%LOCALAPPDATA%`). Each platform uses only the ids
 * in `PLATFORM_FILE_IDS`.
 */
export type FileId =
  | 'bashrc'
  | 'bash_profile'
  | 'bash_aliases'
  | 'profile'
  | 'zshrc'
  | 'zshenv'
  | 'zprofile'
  | 'ghostty'
  | 'ghostty-legacy'
  | 'ghostty-macos'
  | 'ghostty-macos-legacy'
  | 'powershell_profile'
  | 'pwsh_profile'
  | 'windows-terminal'
  | 'windows-terminal-preview'
  | 'windows-terminal-unpackaged';
export const FILE_IDS: readonly FileId[] = [
  'bashrc',
  'bash_profile',
  'bash_aliases',
  'profile',
  'zshrc',
  'zshenv',
  'zprofile',
  'ghostty',
  'ghostty-legacy',
  'ghostty-macos',
  'ghostty-macos-legacy',
  'powershell_profile',
  'pwsh_profile',
  'windows-terminal',
  'windows-terminal-preview',
  'windows-terminal-unpackaged',
];

/**
 * Ghostty config files in Ghostty's load order (later files win):
 * - `ghostty` = `$XDG_CONFIG_HOME/ghostty/config.ghostty`
 * - `ghostty-legacy` = `$XDG_CONFIG_HOME/ghostty/config`
 * - `ghostty-macos` = `~/Library/Application Support/com.mitchellh.ghostty/config.ghostty` (macOS)
 * - `ghostty-macos-legacy` = `~/Library/Application Support/com.mitchellh.ghostty/config` (macOS)
 */
export type GhosttyFileId = Extract<
  FileId,
  'ghostty' | 'ghostty-legacy' | 'ghostty-macos' | 'ghostty-macos-legacy'
>;
export const GHOSTTY_FILE_IDS: readonly GhosttyFileId[] = [
  'ghostty',
  'ghostty-legacy',
  'ghostty-macos',
  'ghostty-macos-legacy',
];

/**
 * PowerShell profiles (`CurrentUserAllHosts`) under the Documents folder:
 * `powershell_profile` = Windows PowerShell 5.1 (`WindowsPowerShell\profile.ps1`),
 * `pwsh_profile` = PowerShell 7 (`PowerShell\profile.ps1`).
 */
export type PowerShellFileId = Extract<
  FileId,
  'powershell_profile' | 'pwsh_profile'
>;
export const POWERSHELL_FILE_IDS: readonly PowerShellFileId[] = [
  'powershell_profile',
  'pwsh_profile',
];

/** Windows Terminal `settings.json`: stable, Preview and unpackaged installs. */
export type WindowsTerminalFileId = Extract<
  FileId,
  | 'windows-terminal'
  | 'windows-terminal-preview'
  | 'windows-terminal-unpackaged'
>;
export const WINDOWS_TERMINAL_FILE_IDS: readonly WindowsTerminalFileId[] = [
  'windows-terminal',
  'windows-terminal-preview',
  'windows-terminal-unpackaged',
];

/** Short names for messages and tabs (the full path comes with each view). */
export const FILE_LABELS: Readonly<Record<FileId, string>> = {
  bashrc: '.bashrc',
  bash_profile: '.bash_profile',
  bash_aliases: '.bash_aliases',
  profile: '.profile',
  zshrc: '.zshrc',
  zshenv: '.zshenv',
  zprofile: '.zprofile',
  ghostty: 'config.ghostty',
  'ghostty-legacy': 'config',
  'ghostty-macos': 'Application Support config.ghostty',
  'ghostty-macos-legacy': 'Application Support config',
  powershell_profile: 'Windows PowerShell profile.ps1',
  pwsh_profile: 'PowerShell 7 profile.ps1',
  'windows-terminal': 'Windows Terminal settings.json',
  'windows-terminal-preview': 'Windows Terminal Preview settings.json',
  'windows-terminal-unpackaged': 'Windows Terminal (unpackaged) settings.json',
};

/** The file ids td reads and writes on each platform. */
export const PLATFORM_FILE_IDS: Readonly<
  Record<TdPlatform, readonly FileId[]>
> = {
  linux: [
    'bashrc',
    'bash_profile',
    'bash_aliases',
    'profile',
    'zshrc',
    'zshenv',
    'zprofile',
    'ghostty',
    'ghostty-legacy',
  ],
  macos: [
    'bashrc',
    'bash_profile',
    'bash_aliases',
    'profile',
    'zshrc',
    'zshenv',
    'zprofile',
    'ghostty',
    'ghostty-legacy',
    'ghostty-macos',
    'ghostty-macos-legacy',
  ],
  windows: [
    'powershell_profile',
    'pwsh_profile',
    'windows-terminal',
    'windows-terminal-preview',
    'windows-terminal-unpackaged',
  ],
};

/** Shell files per shell; the first entry is the one Config mode edits. */
export const SHELL_FILE_IDS: Readonly<Record<ShellName, readonly FileId[]>> = {
  bash: ['bashrc', 'bash_profile', 'bash_aliases', 'profile'],
  zsh: ['zshrc', 'zshenv', 'zprofile'],
};

/** Files whose managed block Config mode can edit. */
export const CONFIG_MODE_FILE_IDS: readonly FileId[] = ['bashrc', 'zshrc'];

export type ThemeMode = 'dark' | 'light';

export interface ApiError {
  error: string;
  /** Extra human-readable detail (for example the failing check output). */
  detail?: string;
}

/** Reason a feature is unavailable on this machine, shown as-is in the UI. */
export interface Availability {
  available: boolean;
  reason?: string;
}

// ---------------------------------------------------------------------------
// Health and session (launch code exchange)

/**
 * `GET /api/health` (public). With `?challenge=<16-128 base64url chars>` the
 * response carries `proof` = base64url HMAC-SHA256 of the challenge keyed by
 * the instance secret, so a second `td` can tell the real instance from a
 * process that took over its port, without sending the secret.
 */
export interface Health {
  app: 'term-dashboard';
  version: string;
  pid: number;
  proof?: string;
}

/** `POST /api/session` (public): redeem the single-use `#c=` launch code. */
export interface SessionRequest {
  code: string;
}
export interface SessionResponse {
  token: string;
}

/** `POST /api/launch-code` (instance secret only; used by a second `td`). */
export interface LaunchCodeResponse {
  code: string;
}

// ---------------------------------------------------------------------------
// Settings (`~/.config/term-dashboard/settings.json`)

export interface Settings {
  theme: ThemeMode;
  /** Preferred port; 0 lets the OS choose. */
  port: number;
  /** Absolute path of the shell for the Terminal page; login shell when unset. */
  terminalShell?: string;
}

/** `GET /api/settings` → `Settings`; `PUT /api/settings` body → `Settings`. */
export type SettingsUpdate = Partial<Settings>;

// ---------------------------------------------------------------------------
// Inventory (`GET /api/inventory`)

export interface ConfigFileRef {
  id: FileId;
  path: string;
  exists: boolean;
}

export interface GhosttyInfo {
  installed: boolean;
  version: string | null;
  /** In Ghostty's load order: `config.ghostty`, then `config` (later wins). */
  files: ConfigFileRef[];
}

/** A gsettings schema id, plus its path when the schema is relocatable. */
export interface SchemaRef {
  schema: string;
  path: string | null;
}

export interface GSettingsTerminalSchemas {
  global: SchemaRef;
  shortcuts: SchemaRef | null;
  /** Where the profile uuid list lives (`profile-uuids` / `list`). */
  profileList: SchemaRef & { key: string };
  /** Where the default profile uuid lives. */
  defaultProfile: SchemaRef & { key: string };
  /** Relocatable profile schema id. */
  profile: string;
  /** Profile path = `profilePathPrefix + uuid + '/'`. */
  profilePathPrefix: string;
  /** Profile key that holds its display name. */
  labelKey: string;
}

export interface GSettingsTerminalInfo {
  kind: TerminalKind;
  label: string;
  installed: boolean;
  version: string | null;
  /** Null when the schemas are not installed. */
  schemas: GSettingsTerminalSchemas | null;
}

export interface ShellInfo {
  shell: ShellName;
  installed: boolean;
  binary: string | null;
  isLoginShell: boolean;
  files: ConfigFileRef[];
  /** The Config-mode file holds a `# >>> term-dashboard >>>` block. */
  managedBlock: boolean;
  ohMyZsh: boolean;
  /** Backup timestamp (`BackupTimestamp`) of the newest backup of any file. */
  lastBackup: string | null;
}

export interface WindowsTerminalFileRef extends ConfigFileRef {
  id: WindowsTerminalFileId;
  /** `Windows Terminal`, `Windows Terminal Preview`, `Windows Terminal (unpackaged)`. */
  label: string;
}

/** Windows Terminal installs, found by their settings files. */
export interface WindowsTerminalInfo {
  files: WindowsTerminalFileRef[];
}

export interface PowerShellInfo {
  fileId: PowerShellFileId;
  /** `Windows PowerShell 5.1` or `PowerShell 7`. */
  label: string;
  installed: boolean;
  binary: string | null;
  path: string;
  exists: boolean;
  /** The profile holds a `# >>> term-dashboard >>>` block. */
  managedBlock: boolean;
  /** Backup timestamp of the newest backup of the profile. */
  lastBackup: string | null;
}

/**
 * What exists on this machine. Every field is always present; the parts a
 * platform does not have are empty: `terminals` (gsettings) and `shells`
 * (bash, zsh) are empty on Windows, `ghostty.files` is empty on Windows,
 * `windowsTerminal` is null and `powershell` empty off Windows.
 */
export interface TerminalInventory {
  /** Absent from td builds before cross-platform support (Linux). */
  platform?: TdPlatform;
  home: string;
  loginShell: string | null;
  ghostty: GhosttyInfo;
  terminals: GSettingsTerminalInfo[];
  shells: ShellInfo[];
  /** Windows only. */
  windowsTerminal?: WindowsTerminalInfo | null;
  /** Windows only: Windows PowerShell 5.1 and PowerShell 7 profiles. */
  powershell?: PowerShellInfo[];
  /**
   * Terminal page: util-linux `script` on Linux, BSD `script` on macOS, a
   * pipe-backed PowerShell on Windows (see `limited`).
   */
  pty: Availability & {
    /** Set when the terminal works without a real pty; what it cannot do. */
    limited?: string[];
  };
}

// ---------------------------------------------------------------------------
// gsettings schema views (`/api/terminals/:kind/...`)

export interface GSettingsRange {
  min: number;
  max: number;
}

export interface GSettingsKeyView {
  name: string;
  /** GVariant type string (`b`, `s`, `as`, `a(ss)`, `(uu)`, `ms`, ...). */
  type: string;
  /** Allowed nicks when the key is an enum (type is then `s`). */
  enum?: string[];
  /** Allowed nicks when the key is a flags key (type is then `as`). */
  flags?: string[];
  range?: GSettingsRange;
  /** `<choices>` of a string key. */
  choices?: string[];
  summary: string;
  description: string;
  /** Current value, GVariant text. */
  value: string;
  /** Effective default (vendor overrides applied), GVariant text. */
  default: string;
  isDefault: boolean;
}

/** `GET /api/terminals/:kind/global`, `.../shortcuts`, `.../profiles/:uuid`. */
export interface GSettingsSchemaView {
  schema: string;
  path: string | null;
  keys: GSettingsKeyView[];
}

/** `PUT /api/terminals/:kind/{global|shortcuts|profiles/:uuid}`. */
export interface GSettingsSetRequest {
  key: string;
  /** GVariant text of the new value. */
  value: string;
}

/** `POST /api/terminals/:kind/{...}/reset`. */
export interface GSettingsResetRequest {
  key: string;
}

export interface TerminalProfileSummary {
  uuid: string;
  label: string;
  isDefault: boolean;
}

/** `GET /api/terminals/:kind/profiles`. */
export interface TerminalProfilesView {
  kind: TerminalKind;
  defaultUuid: string | null;
  profiles: TerminalProfileSummary[];
}

/** `POST /api/terminals/:kind/profiles`. */
export interface CreateProfileRequest {
  label: string;
}
/** `POST /api/terminals/:kind/profiles/:uuid/duplicate`. */
export interface DuplicateProfileRequest {
  label?: string;
}
/**
 * `PUT /api/terminals/:kind/profiles/:uuid/default` has no body.
 * `DELETE /api/terminals/:kind/profiles/:uuid` → 204; deleting the default
 * profile is refused with 422 (never 409).
 */
export interface ProfileCreated {
  uuid: string;
}

// ---------------------------------------------------------------------------
// Save flow shared by file writes

export interface CheckResult {
  ok: boolean;
  /** argv of the check, e.g. `['bash', '-n', '<tmp>']`; empty when skipped. */
  argv: string[];
  output: string;
  /** Why the check did not run (binary missing); `ok` is then true. */
  skipped?: string;
}

/** Returned by every `.../preview` route before anything is written. */
export interface SavePreview {
  fileId: FileId;
  path: string;
  /** Unified diff from current to candidate content; '' when unchanged. */
  diff: string;
  changed: boolean;
  check: CheckResult;
  /** mtime of the file the preview was computed from (null: no file yet). */
  baseMtimeMs: number | null;
  /** The candidate content that a save with the same request writes. */
  candidate: string;
  /**
   * Folder that holds td's backups. A save first copies the current file
   * into a new timestamped subfolder here (nothing when it does not exist).
   */
  backupDir?: string;
}

export interface SaveResult {
  fileId: FileId;
  path: string;
  mtimeMs: number;
  /** Backup of the previous content; null when the file did not exist. */
  backup: BackupRef | null;
  check: CheckResult;
}

// ---------------------------------------------------------------------------
// Ghostty (`/api/ghostty/...`)

export type GhosttyControl =
  | 'bool'
  | 'number'
  | 'color'
  | 'enum'
  | 'theme'
  | 'font'
  | 'text';

export interface GhosttySchemaKey {
  key: string;
  /** Doc comment text without the `# ` prefixes. */
  doc: string;
  /** First default value ('' when the default is empty). */
  default: string;
  /** Every default line in order (several for `keybind`, `palette`, ...). */
  defaults: string[];
  repeatable: boolean;
  control: GhosttyControl;
  /** Allowed values when `control` is `enum`. */
  values?: string[];
}

/** `GET /api/ghostty/schema`. */
export interface GhosttySchema {
  version: string | null;
  keys: GhosttySchemaKey[];
}

export interface GhosttyEntryView {
  key: string;
  value: string;
  /** 1-based line number in the file. */
  line: number;
}

export interface GhosttyIncludeView {
  /** As written (a leading `?` is removed and reported as `optional`). */
  path: string;
  optional: boolean;
  line: number;
}

export interface GhosttyFileView {
  id: GhosttyFileId;
  path: string;
  exists: boolean;
  mtimeMs: number | null;
  entries: GhosttyEntryView[];
  includes: GhosttyIncludeView[];
  /** Set when td will not write the file (it is not UTF-8); the reason. */
  readOnly?: string;
  /**
   * Set when this path resolves to the same real file as another id (a
   * symlink): td reads and writes that file only through the named id.
   */
  sameFileAs?: GhosttyFileId;
}

export interface GhosttyConflict {
  key: string;
  files: GhosttyFileId[];
  /** File whose value Ghostty uses (loaded last). */
  winner: GhosttyFileId;
}

/** `GET /api/ghostty/config`. */
export interface GhosttyConfigView {
  /** In load order. */
  files: GhosttyFileView[];
  /** `ghostty +show-config` output, key to values. */
  effective: Record<string, string[]>;
  conflicts: GhosttyConflict[];
}

export type GhosttyEdit =
  | { op: 'set'; key: string; value: string }
  | { op: 'setList'; key: string; values: string[] }
  | { op: 'unset'; key: string };

/** `POST /api/ghostty/preview` → `GhosttySavePreview`; `POST /api/ghostty/save` → `GhosttySaveResult`. */
export interface GhosttySaveRequest {
  edits: GhosttyEdit[];
  /** mtimes the client last read; a mismatch returns 409. */
  baseMtimes: Partial<Record<GhosttyFileId, number | null>>;
}

export interface GhosttySavePreview {
  previews: SavePreview[];
  warnings: string[];
}

export interface GhosttySaveResult {
  results: SaveResult[];
  /** E.g. an include or the other file still overrides an edited key. */
  warnings: string[];
}

/**
 * `GET /api/ghostty/themes`, `GET /api/ghostty/fonts`,
 * `GET /api/terminals/ptyxis/palettes` (names for the profile `palette` key).
 */
export interface NameList {
  names: string[];
}

// ---------------------------------------------------------------------------
// Shells (`/api/shells/:shell/...`)

export interface ShellAlias {
  name: string;
  command: string;
}

export interface ShellExport {
  name: string;
  value: string;
}

export interface ShellHistory {
  size?: number;
  fileSize?: number;
  ignoreDups?: boolean;
  share?: boolean;
}

export interface OhMyZshModel {
  theme?: string;
  plugins?: string[];
  /** Unknown lines inside the omz block, preserved verbatim. */
  extra?: string[];
}

/**
 * What Config mode edits. Everything except `ohMyZsh` renders into the main
 * `# >>> term-dashboard >>>` block; `ohMyZsh` renders into the
 * `# >>> term-dashboard-omz >>>` block right above `source $ZSH/oh-my-zsh.sh`.
 */
export interface ShellBlockModel {
  aliases: ShellAlias[];
  exports: ShellExport[];
  /** Entries starting with `~/` expand to `$HOME/...` at runtime. */
  path: { prepend: string[]; append: string[] };
  history: ShellHistory;
  /**
   * In a save: absent leaves the oh-my-zsh block as it is; an object that
   * sets nothing (`{}`) or `null` in the JSON body removes the block.
   */
  ohMyZsh?: OhMyZshModel;
  /** Unknown lines inside the main block, preserved verbatim. */
  extra?: string[];
}

export type ManagedBlockName = 'term-dashboard' | 'term-dashboard-omz';

export interface ManagedBlockState {
  name: ManagedBlockName;
  present: boolean;
  /** 1-based line numbers of the start and end markers. */
  startLine: number | null;
  endLine: number | null;
}

export interface OhMyZshState {
  /** The file sources oh-my-zsh at least once. */
  detected: boolean;
  /** 1-based line of the single `source $ZSH/oh-my-zsh.sh`; null if 0 or >1. */
  sourceLine: number | null;
  /** Theme/plugins can be edited (exactly one source line). */
  editable: boolean;
  disabledReason?: string;
}

export type OutsideLineKind =
  | 'alias'
  | 'export'
  | 'path'
  | 'zsh-theme'
  | 'plugins'
  | 'source';

/** A line outside the managed blocks that may interact with them. */
export interface OutsideLine {
  /** 1-based. */
  line: number;
  kind: OutsideLineKind;
  /** Alias or variable name, or the sourced path. */
  name: string | null;
  text: string;
}

/** `GET /api/shells/:shell/files/:fileId`. */
export interface ShellFileView {
  shell: ShellName;
  fileId: FileId;
  path: string;
  exists: boolean;
  content: string;
  mtimeMs: number | null;
  /** True for the Config-mode file of the shell (`bashrc`, `zshrc`). */
  configMode: boolean;
  blocks: {
    main: ManagedBlockState;
    /** zsh only. */
    omz: ManagedBlockState | null;
  };
  /** Parsed managed blocks; null when they are malformed (see `modelError`). */
  model: ShellBlockModel | null;
  /** Duplicate or unclosed markers; Config mode is disabled with this text. */
  modelError?: string;
  outside: OutsideLine[];
  /** zsh only. */
  ohMyZsh: OhMyZshState | null;
  /** Set when td will not write the file (it is not UTF-8); the reason. */
  readOnly?: string;
}

/** `POST /api/shells/:shell/config/{preview|save}`. */
export interface ShellConfigSaveRequest {
  fileId: FileId;
  model: ShellBlockModel;
  baseMtimeMs: number | null;
}

/** `POST /api/shells/:shell/raw/{preview|save}`. */
export interface ShellRawSaveRequest {
  fileId: FileId;
  content: string;
  baseMtimeMs: number | null;
}

/** `GET /api/shells/:shell/oh-my-zsh`. */
export interface OhMyZshCatalog {
  root: string | null;
  themes: string[];
  plugins: string[];
}

// ---------------------------------------------------------------------------
// PowerShell profiles (`/api/powershell/...`, Windows)

export type PSReadLineEditMode = 'Windows' | 'Emacs' | 'Vi';
export const PSREADLINE_EDIT_MODES: readonly PSReadLineEditMode[] = [
  'Windows',
  'Emacs',
  'Vi',
];
export type PSReadLinePredictionSource = 'None' | 'History';
export const PSREADLINE_PREDICTION_SOURCES: readonly PSReadLinePredictionSource[] =
  ['None', 'History'];
export type PSReadLineBellStyle = 'None' | 'Visual' | 'Audible';
export const PSREADLINE_BELL_STYLES: readonly PSReadLineBellStyle[] = [
  'None',
  'Visual',
  'Audible',
];

/** `Set-PSReadLineOption` parameters td manages; unset ones are left alone. */
export interface PSReadLineOptions {
  editMode?: PSReadLineEditMode;
  /** PSReadLine 2.1 or newer (PowerShell 7); 5.1 ships 2.0. */
  predictionSource?: PSReadLinePredictionSource;
  historyNoDuplicates?: boolean;
  bellStyle?: PSReadLineBellStyle;
}

/**
 * What Config mode edits in a PowerShell profile; it renders into the
 * `# >>> term-dashboard >>>` block.
 * - `aliases` become functions (`function gs { git status @args }`), since a
 *   PowerShell alias cannot carry arguments.
 * - `env` sets `$env:NAME` to the literal value.
 * - `prompt` is the body of `function prompt { ... }` (one line).
 */
export interface PowerShellBlockModel {
  aliases: ShellAlias[];
  env: ShellExport[];
  prompt?: string;
  psReadLine: PSReadLineOptions;
  /** Unknown lines inside the block, preserved verbatim. */
  extra?: string[];
}

/** `GET /api/powershell/files/:fileId`. */
export interface PowerShellFileView {
  fileId: PowerShellFileId;
  label: string;
  path: string;
  exists: boolean;
  content: string;
  mtimeMs: number | null;
  block: ManagedBlockState;
  /** Parsed block; null when the markers are malformed (see `modelError`). */
  model: PowerShellBlockModel | null;
  modelError?: string;
  /** Set when td will not write the file (it is not UTF-8); the reason. */
  readOnly?: string;
}

/** `POST /api/powershell/config/{preview|save}`. */
export interface PowerShellConfigSaveRequest {
  fileId: PowerShellFileId;
  model: PowerShellBlockModel;
  baseMtimeMs: number | null;
}

/** `POST /api/powershell/raw/{preview|save}`. */
export interface PowerShellRawSaveRequest {
  fileId: PowerShellFileId;
  content: string;
  baseMtimeMs: number | null;
}

// ---------------------------------------------------------------------------
// Windows Terminal (`/api/windows-terminal/...`, Windows)

/** A JSON value as it appears in settings.json. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/**
 * Appearance keys td edits in `profiles.defaults` and `profiles.list[]`.
 * Dotted keys are nested (`font.face` is `"font": { "face": ... }`).
 */
export type WindowsTerminalAppearanceKey =
  | 'colorScheme'
  | 'font.face'
  | 'font.size'
  | 'font.weight'
  | 'cursorShape'
  | 'cursorColor'
  | 'foreground'
  | 'background'
  | 'selectionBackground'
  | 'opacity'
  | 'useAcrylic'
  | 'backgroundImage'
  | 'backgroundImageOpacity'
  | 'backgroundImageStretchMode'
  | 'padding'
  | 'antialiasingMode'
  | 'intenseTextStyle'
  | 'adjustIndistinguishableColors'
  | 'scrollbarState'
  | 'retroTerminalEffect';

/** Color keys of a `schemes[]` entry (besides `name`). */
export type WindowsTerminalSchemeColor =
  | 'background'
  | 'foreground'
  | 'cursorColor'
  | 'selectionBackground'
  | 'black'
  | 'red'
  | 'green'
  | 'yellow'
  | 'blue'
  | 'purple'
  | 'cyan'
  | 'white'
  | 'brightBlack'
  | 'brightRed'
  | 'brightGreen'
  | 'brightYellow'
  | 'brightBlue'
  | 'brightPurple'
  | 'brightCyan'
  | 'brightWhite';

export interface WindowsTerminalProfileView {
  /** Profiles without a guid are listed but cannot be edited. */
  guid: string | null;
  name: string;
  hidden: boolean;
  source: string | null;
  /** The allowlisted appearance keys the profile sets. */
  appearance: Partial<Record<WindowsTerminalAppearanceKey, JsonValue>>;
}

export interface WindowsTerminalSchemeView {
  name: string;
  colors: Partial<Record<WindowsTerminalSchemeColor, string>>;
}

/** `GET /api/windows-terminal/:fileId`. */
export interface WindowsTerminalView {
  fileId: WindowsTerminalFileId;
  label: string;
  path: string;
  exists: boolean;
  mtimeMs: number | null;
  /** The file is not valid JSONC: the parser's message; nothing can be edited. */
  parseError?: string;
  /** Set when td will not write the file (it is not UTF-8); the reason. */
  readOnly?: string;
  /** `profiles` is an object with `defaults` (not the old bare list). */
  defaultsSupported: boolean;
  defaults: Partial<Record<WindowsTerminalAppearanceKey, JsonValue>>;
  profiles: WindowsTerminalProfileView[];
  schemes: WindowsTerminalSchemeView[];
}

export type WindowsTerminalTarget =
  | { kind: 'defaults' }
  | { kind: 'profile'; guid: string };

export type WindowsTerminalEdit =
  | {
      op: 'set';
      target: WindowsTerminalTarget;
      key: WindowsTerminalAppearanceKey;
      value: JsonValue;
    }
  | {
      op: 'unset';
      target: WindowsTerminalTarget;
      key: WindowsTerminalAppearanceKey;
    }
  /** Create the scheme or set the given colors of an existing one. */
  | {
      op: 'setScheme';
      name: string;
      colors: Partial<Record<WindowsTerminalSchemeColor, string>>;
    }
  | { op: 'removeScheme'; name: string };

/** `POST /api/windows-terminal/:fileId/{preview|save}`. */
export interface WindowsTerminalSaveRequest {
  edits: WindowsTerminalEdit[];
  baseMtimeMs: number | null;
}

// ---------------------------------------------------------------------------
// Backups (`/api/backups/...`)

/** `YYYYMMDDTHHMMSSZ` with an optional `-N` suffix for same-second backups. */
export type BackupTimestamp = string;

export interface BackupRef {
  fileId: FileId;
  ts: BackupTimestamp;
  path: string;
  size: number;
}

export interface GSettingsBackupRef {
  ts: BackupTimestamp;
  path: string;
  kinds: TerminalKind[];
}

/** `GET /api/backups`. */
export interface BackupsView {
  dir: string;
  files: BackupRef[];
  gsettings: GSettingsBackupRef[];
}

/** `GET /api/backups/files/:fileId/:ts`. */
export interface BackupContent {
  ref: BackupRef;
  content: string;
  /** Set when td will not restore the backup (it is not UTF-8); the reason. */
  readOnly?: string;
}

/**
 * Optional body of `POST /api/backups/files/:fileId/:ts/restore`. Without
 * `baseMtimeMs` the restore does not check for concurrent changes.
 */
export interface BackupRestoreRequest {
  baseMtimeMs?: number | null;
}

/**
 * `POST /api/backups/files/:fileId/:ts/{preview|restore}` → `SavePreview` / `SaveResult`;
 * `POST /api/backups/gsettings/:ts/restore` → `{ restored: TerminalKind[] }`.
 */
export interface GSettingsRestoreResult {
  restored: TerminalKind[];
  /** Backup of the settings taken right before the restore (undo point). */
  backup?: GSettingsBackupRef | null;
}

// ---------------------------------------------------------------------------
// Activity stream (`GET /api/activity`, SSE: `data: <ActivityEvent JSON>`)

export const ACTIVITY_LIMITS = {
  /** Commands kept in history (server and client). */
  maxCommands: 500,
  /** Bytes of event data kept in history (server and client). */
  maxBytes: 2 * 1024 * 1024,
  /** Output bytes per command before the rest is replaced by one marker. */
  maxOutputBytesPerCommand: 64 * 1024,
  heartbeatMs: 15_000,
} as const;

export type ActivityStream = 'stdout' | 'stderr';

interface ActivityEventBase {
  /** Command id, shared by all events of one command. */
  id: string;
  ts: number;
}

export interface ActivityStarted extends ActivityEventBase {
  type: 'started';
  argv: string[];
  cwd?: string;
}

export interface ActivityOutput extends ActivityEventBase {
  type: 'output';
  stream: ActivityStream;
  chunk: string;
  /**
   * Truncation marker: set (and `chunk` is a notice) when output past
   * `maxOutputBytesPerCommand` was dropped; the count of dropped bytes.
   */
  truncatedBytes?: number;
}

export interface ActivityExited extends ActivityEventBase {
  type: 'exited';
  /** Exit code; null when killed by a signal or the spawn failed. */
  code: number | null;
  signal: string | null;
  durationMs: number;
  /** Spawn or timeout error message. */
  error?: string;
}

export type ActivityEvent = ActivityStarted | ActivityOutput | ActivityExited;

// ---------------------------------------------------------------------------
// PTY (`/ws/pty`, subprotocols `['td', <token>]`)
// Terminal data travels as binary frames both ways; control messages are JSON
// text frames.

export const PTY_SUBPROTOCOL = 'td';

export const PTY_LIMITS = {
  /** Larger messages close the socket. */
  maxMessageBytes: 64 * 1024,
  maxSessions: 4,
} as const;

export type PtyClientMessage = { type: 'resize'; cols: number; rows: number };

export type PtyServerMessage =
  | { type: 'ready'; pid: number; shell: string }
  | { type: 'exit'; code: number | null; signal: string | null }
  | { type: 'error'; message: string };

// ---------------------------------------------------------------------------
// Route table, so server and client build the same paths.

const seg = encodeURIComponent;

export const API_PATHS = {
  health: '/api/health',
  session: '/api/session',
  launchCode: '/api/launch-code',
  settings: '/api/settings',
  inventory: '/api/inventory',
  activity: '/api/activity',
  pty: '/ws/pty',
  terminalGlobal: (kind: TerminalKind) => `/api/terminals/${seg(kind)}/global`,
  terminalShortcuts: (kind: TerminalKind) =>
    `/api/terminals/${seg(kind)}/shortcuts`,
  terminalProfiles: (kind: TerminalKind) =>
    `/api/terminals/${seg(kind)}/profiles`,
  terminalProfile: (kind: TerminalKind, uuid: string) =>
    `/api/terminals/${seg(kind)}/profiles/${seg(uuid)}`,
  terminalProfileDuplicate: (kind: TerminalKind, uuid: string) =>
    `/api/terminals/${seg(kind)}/profiles/${seg(uuid)}/duplicate`,
  terminalProfileDefault: (kind: TerminalKind, uuid: string) =>
    `/api/terminals/${seg(kind)}/profiles/${seg(uuid)}/default`,
  /** Palette names for the profile `palette` key (`NameList`, Ptyxis only). */
  terminalPalettes: (kind: TerminalKind) =>
    `/api/terminals/${seg(kind)}/palettes`,
  /** `POST <global|shortcuts|profile path>/reset`, body `GSettingsResetRequest`. */
  terminalReset: (schemaPath: string) => `${schemaPath}/reset`,
  ghosttySchema: '/api/ghostty/schema',
  ghosttyConfig: '/api/ghostty/config',
  ghosttyThemes: '/api/ghostty/themes',
  ghosttyFonts: '/api/ghostty/fonts',
  ghosttyPreview: '/api/ghostty/preview',
  ghosttySave: '/api/ghostty/save',
  shellFile: (shell: ShellName, fileId: FileId) =>
    `/api/shells/${seg(shell)}/files/${seg(fileId)}`,
  shellConfig: (shell: ShellName, action: 'preview' | 'save') =>
    `/api/shells/${seg(shell)}/config/${action}`,
  shellRaw: (shell: ShellName, action: 'preview' | 'save') =>
    `/api/shells/${seg(shell)}/raw/${action}`,
  ohMyZsh: (shell: ShellName) => `/api/shells/${seg(shell)}/oh-my-zsh`,
  powershellFile: (fileId: PowerShellFileId) =>
    `/api/powershell/files/${seg(fileId)}`,
  powershellConfig: (action: 'preview' | 'save') =>
    `/api/powershell/config/${action}`,
  powershellRaw: (action: 'preview' | 'save') =>
    `/api/powershell/raw/${action}`,
  windowsTerminal: (fileId: WindowsTerminalFileId) =>
    `/api/windows-terminal/${seg(fileId)}`,
  windowsTerminalAction: (
    fileId: WindowsTerminalFileId,
    action: 'preview' | 'save',
  ) => `/api/windows-terminal/${seg(fileId)}/${action}`,
  backups: '/api/backups',
  backupFile: (fileId: FileId, ts: BackupTimestamp) =>
    `/api/backups/files/${seg(fileId)}/${seg(ts)}`,
  backupFileAction: (
    fileId: FileId,
    ts: BackupTimestamp,
    action: 'preview' | 'restore',
  ) => `/api/backups/files/${seg(fileId)}/${seg(ts)}/${action}`,
  gsettingsRestore: (ts: BackupTimestamp) =>
    `/api/backups/gsettings/${seg(ts)}/restore`,
} as const;
