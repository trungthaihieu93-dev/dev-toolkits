/**
 * The Config-mode model of a PowerShell profile and its rendering into the
 * `# >>> term-dashboard >>>` block (the same markers as the bash and zsh
 * block). `parsePowerShellBlock` reads back exactly what
 * `renderPowerShellBlock` writes; any other line inside the block is kept
 * verbatim in `extra`.
 *
 * Values are single-quoted (`psSingleQuote`), so `$env:NAME = '...'` assigns
 * the literal text. Alias commands and the prompt body are PowerShell code
 * the user writes, as with bash aliases; they must be one line with
 * balanced braces so they stay inside their function.
 *
 * Profiles on Windows usually use CRLF line endings: the codec works on LF
 * text and writes CRLF back when the file used it.
 */
import type {
  ManagedBlockState,
  PowerShellBlockModel,
  PSReadLineOptions,
} from '../api';
import {
  PSREADLINE_BELL_STYLES,
  PSREADLINE_EDIT_MODES,
  PSREADLINE_PREDICTION_SOURCES,
} from '../api';
import {
  findBlock,
  MAIN_BLOCK,
  setMainBlock,
  type BlockResult,
} from './managed-block';
import { BLOCK_HEADER } from './model';

const FUNCTION_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MARKER_LINE = /^\s*# (>>>|<<<) /m;
const MAX_TEXT = 8192;
/** PowerShell treats the typographic single quotes like `'`. */
const QUOTES = "'‘’‚‛";

/**
 * One PowerShell single-quoted string; quote characters are doubled. The
 * same rule as `psQuote` in libs/core, which this browser-safe library
 * cannot import (it pulls in node:child_process).
 */
export function psSingleQuote(value: string): string {
  return `'${value.replace(/['‘’‚‛]/g, (q) => q + q)}'`;
}

/** The value of a whole `'...'` string, or null when it is not one. */
export function psUnquote(text: string): string | null {
  if (text.length < 2 || !QUOTES.includes(text[0])) return null;
  let out = '';
  for (let i = 1; i < text.length; i++) {
    const c = text[i];
    if (!QUOTES.includes(c)) {
      out += c;
      continue;
    }
    if (i === text.length - 1) return out; // closing quote
    if (text[i + 1] !== c) return null; // a lone quote ends the string early
    out += c;
    i++;
  }
  return null; // unclosed
}

export function emptyPowerShellModel(): PowerShellBlockModel {
  return { aliases: [], env: [], psReadLine: {} };
}

const ALIAS_PREFIX = (name: string) =>
  `Remove-Item -LiteralPath ${psSingleQuote(`Alias:${name}`)} -Force -ErrorAction SilentlyContinue; function ${name} { `;
const PSRL_PREFIX =
  'if (Get-Command Set-PSReadLineOption -ErrorAction SilentlyContinue) { Set-PSReadLineOption ';
/**
 * `-PredictionSource` exists from PSReadLine 2.1; Windows PowerShell 5.1
 * ships 2.0, where passing it fails the whole call. It gets its own line
 * that runs only where the parameter exists.
 */
const PREDICTION_PREFIX =
  "if ((Get-Command Set-PSReadLineOption -ErrorAction SilentlyContinue).Parameters.Keys -contains 'PredictionSource') { Set-PSReadLineOption -PredictionSource ";

/** Braces never close more than they opened, and end balanced. */
function balancedBraces(code: string): boolean {
  let depth = 0;
  for (const c of code) {
    if (c === '{') depth++;
    else if (c === '}' && --depth < 0) return false;
  }
  return depth === 0;
}

function checkCode(errors: string[], what: string, code: string): void {
  if (code.trim() === '') errors.push(`${what} is empty`);
  if (/[\r\n\0]/.test(code)) {
    errors.push(`${what} must be one line without NUL bytes`);
  }
  if (code.length > MAX_TEXT)
    errors.push(`${what} is longer than ${MAX_TEXT} characters`);
  if (!balancedBraces(code)) errors.push(`${what} has unbalanced { }`);
}

/** Problems that would make the rendered block wrong; empty when valid. */
export function validatePowerShellModel(model: PowerShellBlockModel): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const { name, command } of model.aliases) {
    if (!FUNCTION_NAME.test(name)) {
      errors.push(`invalid alias name ${JSON.stringify(name)}`);
    } else if (name.toLowerCase() === 'prompt') {
      errors.push('set the prompt in the Prompt field, not as an alias');
    } else if (seen.has(name.toLowerCase())) {
      errors.push(`alias "${name}" is defined twice`);
    }
    seen.add(name.toLowerCase());
    checkCode(errors, `alias "${name}"`, command);
  }
  const vars = new Set<string>();
  for (const { name, value } of model.env) {
    if (!ENV_NAME.test(name)) {
      errors.push(`invalid variable name ${JSON.stringify(name)}`);
    } else if (vars.has(name.toLowerCase())) {
      errors.push(`variable "${name}" is set twice`);
    }
    vars.add(name.toLowerCase());
    if (/[\r\n\0]/.test(value)) {
      errors.push(`variable "${name}" must be one line without NUL bytes`);
    }
    if (value.length > MAX_TEXT) {
      errors.push(`variable "${name}" is longer than ${MAX_TEXT} characters`);
    }
  }
  if (model.prompt !== undefined) checkCode(errors, 'the prompt', model.prompt);
  const o = model.psReadLine;
  const oneOf = <T extends string>(
    what: string,
    value: T | undefined,
    allowed: readonly T[],
  ) => {
    if (value !== undefined && !allowed.includes(value)) {
      errors.push(`${what} must be one of ${allowed.join(', ')}`);
    }
  };
  oneOf('PSReadLine edit mode', o.editMode, PSREADLINE_EDIT_MODES);
  oneOf(
    'PSReadLine prediction source',
    o.predictionSource,
    PSREADLINE_PREDICTION_SOURCES,
  );
  oneOf('PSReadLine bell style', o.bellStyle, PSREADLINE_BELL_STYLES);
  if (
    o.historyNoDuplicates !== undefined &&
    typeof o.historyNoDuplicates !== 'boolean'
  ) {
    errors.push('PSReadLine history-no-duplicates must be true or false');
  }
  for (const line of model.extra ?? []) {
    if (/[\r\n\0]/.test(line) || MARKER_LINE.test(line)) {
      errors.push(
        'an extra line contains a line break, a NUL byte or a block marker',
      );
    }
  }
  return errors;
}

/** Arguments of the main `Set-PSReadLineOption` line (all but PredictionSource). */
function psReadLineArgs(o: PSReadLineOptions): string {
  const args: string[] = [];
  if (o.editMode) args.push(`-EditMode ${o.editMode}`);
  if (o.historyNoDuplicates !== undefined) {
    args.push(`-HistoryNoDuplicates:$${String(o.historyNoDuplicates)}`);
  }
  if (o.bellStyle) args.push(`-BellStyle ${o.bellStyle}`);
  return args.join(' ');
}

/** The block body (without markers) for a valid model. */
export function renderPowerShellBlock(model: PowerShellBlockModel): string {
  const lines = [BLOCK_HEADER];
  for (const { name, value } of model.env) {
    lines.push(`$env:${name} = ${psSingleQuote(value)}`);
  }
  for (const { name, command } of model.aliases) {
    lines.push(`${ALIAS_PREFIX(name)}${command} @args }`);
  }
  if (model.prompt !== undefined) {
    lines.push(`function prompt { ${model.prompt} }`);
  }
  const args = psReadLineArgs(model.psReadLine);
  if (args) lines.push(`${PSRL_PREFIX}${args} }`);
  if (model.psReadLine.predictionSource) {
    lines.push(`${PREDICTION_PREFIX}${model.psReadLine.predictionSource} }`);
  }
  lines.push(...(model.extra ?? []));
  return lines.join('\n');
}

function parsePSReadLine(args: string): PSReadLineOptions | null {
  const out: PSReadLineOptions = {};
  const tokens = args.split(' ');
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const next = tokens[i + 1];
    if (t === '-EditMode' && PSREADLINE_EDIT_MODES.includes(next as never)) {
      out.editMode = next as PSReadLineOptions['editMode'];
      i++;
    } else if (
      t === '-BellStyle' &&
      PSREADLINE_BELL_STYLES.includes(next as never)
    ) {
      out.bellStyle = next as PSReadLineOptions['bellStyle'];
      i++;
    } else if (t === '-HistoryNoDuplicates:$true') {
      out.historyNoDuplicates = true;
    } else if (t === '-HistoryNoDuplicates:$false') {
      out.historyNoDuplicates = false;
    } else {
      return null;
    }
  }
  return out;
}

const ALIAS_LINE =
  /^Remove-Item -LiteralPath 'Alias:([A-Za-z_][A-Za-z0-9_-]*)' -Force -ErrorAction SilentlyContinue; function ([A-Za-z_][A-Za-z0-9_-]*) \{ (.*) @args \}$/;
const ENV_LINE = /^\$env:([A-Za-z_][A-Za-z0-9_]*) = (.*)$/;
const PROMPT_LINE = /^function prompt \{ (.*) \}$/;

/** Read the block body back into a model; unknown lines go to `extra`. */
export function parsePowerShellBlock(body: string): PowerShellBlockModel {
  const model = emptyPowerShellModel();
  const extra: string[] = [];
  let psReadLineSeen = false;
  let predictionSeen = false;
  for (const line of body.split('\n')) {
    if (line === BLOCK_HEADER) continue;
    if (!predictionSeen && line.startsWith(PREDICTION_PREFIX)) {
      const source = line.slice(PREDICTION_PREFIX.length);
      const value = source.endsWith(' }') ? source.slice(0, -2) : '';
      if (PSREADLINE_PREDICTION_SOURCES.includes(value as never)) {
        predictionSeen = true;
        model.psReadLine.predictionSource =
          value as PSReadLineOptions['predictionSource'];
        continue;
      }
    }
    const alias = ALIAS_LINE.exec(line);
    if (alias && alias[1] === alias[2]) {
      model.aliases.push({ name: alias[1], command: alias[3] });
      continue;
    }
    const env = ENV_LINE.exec(line);
    const value = env ? psUnquote(env[2]) : null;
    if (env && value !== null) {
      model.env.push({ name: env[1], value });
      continue;
    }
    const prompt = PROMPT_LINE.exec(line);
    if (prompt && model.prompt === undefined) {
      model.prompt = prompt[1];
      continue;
    }
    if (
      !psReadLineSeen &&
      line.startsWith(PSRL_PREFIX) &&
      line.endsWith(' }')
    ) {
      const options = parsePSReadLine(
        line.slice(PSRL_PREFIX.length, -' }'.length),
      );
      if (options) {
        model.psReadLine = options;
        psReadLineSeen = true;
        continue;
      }
    }
    if (line.trim() !== '') extra.push(line);
  }
  if (extra.length > 0) model.extra = extra;
  return model;
}

const isEmpty = (m: PowerShellBlockModel) =>
  m.aliases.length === 0 &&
  m.env.length === 0 &&
  m.prompt === undefined &&
  psReadLineArgs(m.psReadLine) === '' &&
  m.psReadLine.predictionSource === undefined &&
  (m.extra ?? []).length === 0;

const toLf = (text: string) => text.replace(/\r\n/g, '\n');

export interface PowerShellAnalysis {
  block: ManagedBlockState;
  model: PowerShellBlockModel | null;
  modelError?: string;
}

/** The block's position and model; a file without a block has an empty model. */
export function analyzePowerShellFile(content: string): PowerShellAnalysis {
  const found = findBlock(toLf(content), MAIN_BLOCK);
  if (!found.ok) {
    return {
      block: {
        name: MAIN_BLOCK,
        present: false,
        startLine: null,
        endLine: null,
      },
      model: null,
      modelError: found.error,
    };
  }
  const span = found.value;
  return {
    block: {
      name: MAIN_BLOCK,
      present: span !== null,
      startLine: span ? span.start + 1 : null,
      endLine: span ? span.end + 1 : null,
    },
    model: span ? parsePowerShellBlock(span.body) : emptyPowerShellModel(),
  };
}

/**
 * Write `model` into the file's managed block (an empty model removes it).
 * Lines outside the block are untouched; CRLF files stay CRLF.
 */
export function applyPowerShellModel(
  content: string,
  model: PowerShellBlockModel,
): BlockResult<string> {
  const problems = validatePowerShellModel(model);
  if (problems.length) return { ok: false, error: problems.join('; ') };
  // Windows PowerShell 5.1 reads a file without a byte order mark in the
  // ANSI code page: a BOM is kept even when the first line is the block.
  const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
  const crlf = content.includes('\r\n');
  const result = setMainBlock(
    toLf(content.slice(bom.length)),
    isEmpty(model) ? null : renderPowerShellBlock(model),
  );
  if (!result.ok) return result;
  const text = crlf ? result.value.replace(/\n/g, '\r\n') : result.value;
  return { ok: true, value: bom + text };
}
