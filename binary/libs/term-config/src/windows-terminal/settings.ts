/**
 * The parts of Windows Terminal's `settings.json` td edits: the appearance
 * keys of `profiles.defaults` and `profiles.list[]`, and `schemes`. Every
 * other key (actions, keybindings, launch settings, a profile's command
 * line) is read only to find its way around and is never changed.
 */
import type {
  JsonValue,
  WindowsTerminalAppearanceKey,
  WindowsTerminalEdit,
  WindowsTerminalProfileView,
  WindowsTerminalSchemeColor,
  WindowsTerminalSchemeView,
  WindowsTerminalTarget,
  WindowsTerminalView,
} from '../api';
import {
  appendJsonc,
  findNode,
  findProp,
  JsoncError,
  nodeValue,
  parseJsonc,
  removeJsonc,
  setJsonc,
  type JsoncNode,
  type JsoncPath,
} from './jsonc';

export type WindowsTerminalKeyKind =
  | 'string'
  | 'color'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'enum';

export interface WindowsTerminalKeySpec {
  key: WindowsTerminalAppearanceKey;
  label: string;
  kind: WindowsTerminalKeyKind;
  values?: readonly string[];
  min?: number;
  max?: number;
  doc: string;
}

/** The appearance keys td edits, in form order. */
export const WT_APPEARANCE_KEYS: readonly WindowsTerminalKeySpec[] = [
  {
    key: 'colorScheme',
    label: 'Color scheme',
    kind: 'string',
    doc: 'Name of a scheme from the schemes list (or a built-in one).',
  },
  {
    key: 'font.face',
    label: 'Font face',
    kind: 'string',
    doc: 'Font family name, for example "Cascadia Mono".',
  },
  {
    key: 'font.size',
    label: 'Font size',
    kind: 'number',
    min: 1,
    max: 128,
    doc: 'Font size in points.',
  },
  {
    key: 'font.weight',
    label: 'Font weight',
    kind: 'enum',
    values: [
      'thin',
      'extra-light',
      'light',
      'semi-light',
      'normal',
      'medium',
      'semi-bold',
      'bold',
      'extra-bold',
      'black',
      'extra-black',
    ],
    doc: 'Weight of the font.',
  },
  {
    key: 'cursorShape',
    label: 'Cursor shape',
    kind: 'enum',
    values: [
      'bar',
      'vintage',
      'underscore',
      'doubleUnderscore',
      'filledBox',
      'emptyBox',
    ],
    doc: 'Shape of the text cursor.',
  },
  {
    key: 'cursorColor',
    label: 'Cursor color',
    kind: 'color',
    doc: 'Overrides the scheme cursor color (#RRGGBB).',
  },
  {
    key: 'foreground',
    label: 'Foreground',
    kind: 'color',
    doc: 'Overrides the scheme foreground (#RRGGBB).',
  },
  {
    key: 'background',
    label: 'Background',
    kind: 'color',
    doc: 'Overrides the scheme background (#RRGGBB).',
  },
  {
    key: 'selectionBackground',
    label: 'Selection background',
    kind: 'color',
    doc: 'Overrides the scheme selection color (#RRGGBB).',
  },
  {
    key: 'opacity',
    label: 'Opacity',
    kind: 'integer',
    min: 0,
    max: 100,
    doc: 'Window background opacity in percent.',
  },
  {
    key: 'useAcrylic',
    label: 'Acrylic',
    kind: 'boolean',
    doc: 'Blur the background (acrylic material).',
  },
  {
    key: 'backgroundImage',
    label: 'Background image',
    kind: 'string',
    doc: 'Path or URI of an image, or "desktopWallpaper".',
  },
  {
    key: 'backgroundImageOpacity',
    label: 'Background image opacity',
    kind: 'number',
    min: 0,
    max: 1,
    doc: 'From 0 (invisible) to 1 (opaque).',
  },
  {
    key: 'backgroundImageStretchMode',
    label: 'Background image stretch',
    kind: 'enum',
    values: ['none', 'fill', 'uniform', 'uniformToFill'],
    doc: 'How the image fills the window.',
  },
  {
    key: 'padding',
    label: 'Padding',
    kind: 'string',
    doc: 'Pixels around the text: "8", "8, 4" or "left, top, right, bottom".',
  },
  {
    key: 'antialiasingMode',
    label: 'Antialiasing',
    kind: 'enum',
    values: ['grayscale', 'cleartype', 'aliased'],
    doc: 'Text antialiasing.',
  },
  {
    key: 'intenseTextStyle',
    label: 'Intense text style',
    kind: 'enum',
    values: ['none', 'bold', 'bright', 'all'],
    doc: 'How intense (bold) text is drawn.',
  },
  {
    key: 'adjustIndistinguishableColors',
    label: 'Adjust indistinguishable colors',
    kind: 'enum',
    values: ['never', 'indexed', 'always'],
    doc: 'Raise the contrast of text that would be hard to read.',
  },
  {
    key: 'scrollbarState',
    label: 'Scrollbar',
    kind: 'enum',
    values: ['visible', 'hidden', 'always'],
    doc: 'When the scrollbar shows.',
  },
  {
    key: 'retroTerminalEffect',
    label: 'Retro effect',
    kind: 'boolean',
    doc: 'Scan lines and glowing text.',
  },
];

export const WT_SCHEME_COLORS: readonly WindowsTerminalSchemeColor[] = [
  'background',
  'foreground',
  'cursorColor',
  'selectionBackground',
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'purple',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightPurple',
  'brightCyan',
  'brightWhite',
];

const SPEC = new Map(WT_APPEARANCE_KEYS.map((s) => [s.key, s]));
const COLOR = /^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/;
const PADDING = /^\d{1,4}(?:\s*,\s*\d{1,4}){0,3}$/;
const GUID =
  /^\{[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}$/;
const MAX_TEXT = 1024;
export const MAX_WT_EDITS = 500;

export function isAppearanceKey(
  key: unknown,
): key is WindowsTerminalAppearanceKey {
  return (
    typeof key === 'string' && SPEC.has(key as WindowsTerminalAppearanceKey)
  );
}

export function isSchemeColor(key: unknown): key is WindowsTerminalSchemeColor {
  return (
    typeof key === 'string' &&
    (WT_SCHEME_COLORS as readonly string[]).includes(key)
  );
}

export const isWtColor = (v: unknown): v is string =>
  typeof v === 'string' && COLOR.test(v);

const hasControl = (s: string) =>
  [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

/** Why `value` is not valid for `key`; null when it is. */
export function appearanceValueError(
  key: WindowsTerminalAppearanceKey,
  value: JsonValue,
): string | null {
  const spec = SPEC.get(key) as WindowsTerminalKeySpec;
  const bad = (what: string) => `${key} must be ${what}`;
  switch (spec.kind) {
    case 'string':
      if (
        typeof value !== 'string' ||
        value === '' ||
        value.length > MAX_TEXT
      ) {
        return bad(`a text of 1-${MAX_TEXT} characters`);
      }
      if (hasControl(value)) return bad('text without control characters');
      if (key === 'padding' && !PADDING.test(value)) {
        return bad('1 to 4 numbers separated by commas');
      }
      return null;
    case 'color':
      return isWtColor(value) ? null : bad('a color like #1E1E2E');
    case 'boolean':
      return typeof value === 'boolean' ? null : bad('true or false');
    case 'enum':
      return typeof value === 'string' && spec.values?.includes(value)
        ? null
        : bad(`one of ${spec.values?.join(', ')}`);
    case 'number':
    case 'integer': {
      const ok =
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (spec.kind === 'number' || Number.isInteger(value)) &&
        value >= (spec.min ?? -Infinity) &&
        value <= (spec.max ?? Infinity);
      return ok
        ? null
        : bad(
            `${spec.kind === 'integer' ? 'a whole number' : 'a number'} from ${spec.min} to ${spec.max}`,
          );
    }
  }
}

const keyPath = (key: WindowsTerminalAppearanceKey): string[] => key.split('.');

function appearanceOf(
  node: JsoncNode | undefined,
): Partial<Record<WindowsTerminalAppearanceKey, JsonValue>> {
  const out: Partial<Record<WindowsTerminalAppearanceKey, JsonValue>> = {};
  if (!node || node.type !== 'object') return out;
  for (const { key } of WT_APPEARANCE_KEYS) {
    const found = findNode(node, keyPath(key));
    if (found) out[key] = nodeValue(found);
  }
  return out;
}

const text = (node: JsoncNode | undefined): string | null =>
  node?.type === 'string' ? node.value : null;

/** Where the profiles live: `profiles.list` (object form) or `profiles` (old array form). */
function profileList(root: JsoncNode): {
  list: JsoncNode | undefined;
  listPath: JsoncPath;
  defaultsSupported: boolean;
} {
  const profiles = findProp(root, 'profiles')?.value;
  if (profiles?.type === 'array') {
    return { list: profiles, listPath: ['profiles'], defaultsSupported: false };
  }
  return {
    list: profiles ? findProp(profiles, 'list')?.value : undefined,
    listPath: ['profiles', 'list'],
    defaultsSupported: profiles === undefined || profiles.type === 'object',
  };
}

export type WindowsTerminalDocument = Pick<
  WindowsTerminalView,
  'defaultsSupported' | 'defaults' | 'profiles' | 'schemes'
>;

export type WtResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      /** invalid: bad input (400); notFound: unknown profile or scheme (404); unprocessable (422). */
      kind: 'invalid' | 'notFound' | 'unprocessable';
      error: string;
    };

function parseRoot(content: string): WtResult<JsoncNode> {
  try {
    const root = parseJsonc(content);
    if (root.type !== 'object') {
      return {
        ok: false,
        kind: 'unprocessable',
        error: 'settings.json is not a JSON object',
      };
    }
    return { ok: true, value: root };
  } catch (error) {
    if (error instanceof JsoncError) {
      return { ok: false, kind: 'unprocessable', error: error.message };
    }
    throw error;
  }
}

/** The editable view of a settings file; an empty file reads as `{}`. */
export function readWindowsTerminal(
  content: string,
): WtResult<WindowsTerminalDocument> {
  const parsed = parseRoot(content.trim() === '' ? '{}' : content);
  if (!parsed.ok) return parsed;
  const root = parsed.value;
  const { list, defaultsSupported } = profileList(root);
  const profilesNode = findProp(root, 'profiles')?.value;
  const defaultsNode =
    defaultsSupported && profilesNode
      ? findProp(profilesNode, 'defaults')?.value
      : undefined;
  const profiles: WindowsTerminalProfileView[] = [];
  if (list?.type === 'array') {
    for (const item of list.items) {
      if (item.type !== 'object') continue;
      const guid = text(findProp(item, 'guid')?.value);
      const hidden = findProp(item, 'hidden')?.value;
      profiles.push({
        guid: guid !== null && GUID.test(guid) ? guid : null,
        name: text(findProp(item, 'name')?.value) ?? '(unnamed)',
        hidden: hidden?.type === 'boolean' ? hidden.value : false,
        source: text(findProp(item, 'source')?.value),
        appearance: appearanceOf(item),
      });
    }
  }
  const schemes: WindowsTerminalSchemeView[] = [];
  const schemesNode = findProp(root, 'schemes')?.value;
  if (schemesNode?.type === 'array') {
    for (const item of schemesNode.items) {
      const name = text(findProp(item, 'name')?.value);
      if (item.type !== 'object' || name === null) continue;
      const colors: WindowsTerminalSchemeView['colors'] = {};
      for (const c of WT_SCHEME_COLORS) {
        const v = text(findProp(item, c)?.value);
        if (v !== null) colors[c] = v;
      }
      schemes.push({ name, colors });
    }
  }
  return {
    ok: true,
    value: {
      defaultsSupported,
      defaults: appearanceOf(defaultsNode),
      profiles,
      schemes,
    },
  };
}

function targetPath(
  root: JsoncNode,
  target: WindowsTerminalTarget,
): WtResult<JsoncPath> {
  const { list, listPath, defaultsSupported } = profileList(root);
  if (target.kind === 'defaults') {
    if (!defaultsSupported) {
      return {
        ok: false,
        kind: 'unprocessable',
        error:
          '"profiles" is a plain list in this file, so it has no "defaults"; edit a profile instead',
      };
    }
    return { ok: true, value: ['profiles', 'defaults'] };
  }
  const want = target.guid.toLowerCase();
  const matches: number[] = [];
  if (list?.type === 'array') {
    list.items.forEach((item, i) => {
      if (text(findProp(item, 'guid')?.value)?.toLowerCase() === want) {
        matches.push(i);
      }
    });
  }
  if (matches.length === 0) {
    return { ok: false, kind: 'notFound', error: `no profile ${target.guid}` };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      kind: 'unprocessable',
      error: `profile ${target.guid} appears ${matches.length} times; fix the file in Windows Terminal`,
    };
  }
  return { ok: true, value: [...listPath, matches[0]] };
}

function schemeIndex(root: JsoncNode, name: string): number | null {
  const schemes = findProp(root, 'schemes')?.value;
  if (schemes?.type !== 'array') return null;
  // The last scheme of that name is the one Windows Terminal uses.
  for (let i = schemes.items.length - 1; i >= 0; i--) {
    if (text(findProp(schemes.items[i], 'name')?.value) === name) return i;
  }
  return null;
}

/** Problems with the edit list itself (keys, values, names); empty when valid. */
export function validateWindowsTerminalEdits(
  edits: readonly WindowsTerminalEdit[],
): string[] {
  const errors: string[] = [];
  if (edits.length === 0 || edits.length > MAX_WT_EDITS) {
    errors.push(`edits must hold 1-${MAX_WT_EDITS} entries`);
  }
  for (const edit of edits) {
    if (edit.op === 'set' || edit.op === 'unset') {
      if (!isAppearanceKey(edit.key)) {
        errors.push(
          `${JSON.stringify(edit.key)} is not an appearance key td edits`,
        );
        continue;
      }
      if (edit.target.kind === 'profile' && !GUID.test(edit.target.guid)) {
        errors.push(`invalid profile guid ${JSON.stringify(edit.target.guid)}`);
      }
      if (edit.op === 'set') {
        const why = appearanceValueError(edit.key, edit.value);
        if (why) errors.push(why);
      }
    } else {
      if (
        typeof edit.name !== 'string' ||
        edit.name.trim() === '' ||
        edit.name.length > 256 ||
        hasControl(edit.name)
      ) {
        errors.push(
          'a scheme name must be 1-256 characters without control characters',
        );
      }
      if (edit.op === 'setScheme') {
        for (const [color, value] of Object.entries(edit.colors)) {
          if (!isSchemeColor(color)) {
            errors.push(`${JSON.stringify(color)} is not a scheme color`);
          } else if (!isWtColor(value)) {
            errors.push(`scheme color ${color} must look like #1E1E2E`);
          }
        }
      }
    }
  }
  return errors;
}

/**
 * Apply the edits to the file text. Each edit replaces or inserts one value
 * (or removes one member); everything else in the file stays as it was.
 */
export function applyWindowsTerminalEdits(
  content: string,
  edits: readonly WindowsTerminalEdit[],
): WtResult<string> {
  const errors = validateWindowsTerminalEdits(edits);
  if (errors.length > 0) {
    return { ok: false, kind: 'invalid', error: errors.join('; ') };
  }
  const start = parseRoot(content.trim() === '' ? '{}' : content);
  if (!start.ok) return start;
  let out = content.trim() === '' ? '{}\n' : content;
  for (const edit of edits) {
    const root = parseJsonc(out);
    if (edit.op === 'set' || edit.op === 'unset') {
      const target = targetPath(root, edit.target);
      if (!target.ok) return target;
      const path = [...target.value, ...keyPath(edit.key)];
      out =
        edit.op === 'set'
          ? setJsonc(out, path, edit.value)
          : removeJsonc(out, path);
    } else if (edit.op === 'setScheme') {
      const index = schemeIndex(root, edit.name);
      if (index !== null) {
        for (const color of WT_SCHEME_COLORS) {
          const value = edit.colors[color];
          if (value !== undefined) {
            out = setJsonc(out, ['schemes', index, color], value);
          }
        }
      } else {
        const scheme: Record<string, JsonValue> = { name: edit.name };
        for (const color of WT_SCHEME_COLORS) {
          const value = edit.colors[color];
          if (value !== undefined) scheme[color] = value;
        }
        const schemes = findProp(root, 'schemes')?.value;
        out =
          schemes?.type === 'array'
            ? appendJsonc(out, ['schemes'], scheme)
            : setJsonc(out, ['schemes'], [scheme]);
      }
    } else {
      const index = schemeIndex(root, edit.name);
      if (index === null) {
        return {
          ok: false,
          kind: 'notFound',
          error: `no scheme ${JSON.stringify(edit.name)}`,
        };
      }
      out = removeJsonc(out, ['schemes', index]);
    }
  }
  // Every edit keeps the document valid; check once more before it is written.
  const end = parseRoot(out);
  if (!end.ok) {
    return {
      ok: false,
      kind: 'unprocessable',
      error: `the edited file does not parse: ${end.error}`,
    };
  }
  return { ok: true, value: out };
}

/** Syntax check for a save: the parser error, or null when the text is valid JSONC. */
export function jsoncSyntaxError(content: string): string | null {
  if (content.trim() === '') return null;
  const parsed = parseRoot(content);
  return parsed.ok ? null : parsed.error;
}
