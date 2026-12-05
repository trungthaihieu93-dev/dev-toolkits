import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WindowsTerminalEdit } from '../api';
import { nodeValue, parseJsonc } from './jsonc';
import {
  appearanceValueError,
  applyWindowsTerminalEdits,
  jsoncSyntaxError,
  readWindowsTerminal,
  WT_APPEARANCE_KEYS,
} from './settings';

const fixture = readFileSync(
  join(__dirname, '..', '__fixtures__', 'windows-terminal-settings.jsonc.txt'),
  'utf8',
);
const POWERSHELL = '{61c54bbd-c2c6-5271-96e7-009a87ff44bf}';
const CMD = '{0caa0dad-35be-5f56-a8ff-afceeeaa6101}';

function apply(edits: WindowsTerminalEdit[], text = fixture): string {
  const r = applyWindowsTerminalEdits(text, edits);
  if (!r.ok) throw new Error(`${r.kind}: ${r.error}`);
  return r.value;
}

/** The text of every `// ` comment, in order (URLs in strings have no `// `). */
const comments = (text: string) =>
  text.split('\n').flatMap((l) => /\/\/ .*$/.exec(l) ?? []);

describe('readWindowsTerminal', () => {
  it('reads defaults, profiles and schemes', () => {
    const r = readWindowsTerminal(fixture);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.defaultsSupported).toBe(true);
    expect(r.value.defaults).toEqual({ 'font.face': 'Cascadia Mono' });
    expect(r.value.profiles).toEqual([
      {
        guid: POWERSHELL,
        name: 'Windows PowerShell',
        hidden: false,
        source: null,
        appearance: {},
      },
      {
        guid: CMD,
        name: 'Command Prompt',
        hidden: false,
        source: null,
        appearance: {},
      },
      {
        guid: '{b453ae62-4e3d-5e58-b989-0a998ec441b8}',
        name: 'Azure Cloud Shell',
        hidden: true,
        source: 'Windows.Terminal.Azure',
        appearance: {},
      },
    ]);
    expect(r.value.schemes.map((s) => s.name)).toEqual(['Catppuccin Mocha']);
    expect(r.value.schemes[0].colors.background).toBe('#1E1E2E');
  });

  it('reads the old bare profile list, which has no defaults', () => {
    const r = readWindowsTerminal(
      `{ "profiles": [ { "guid": "${CMD}", "name": "cmd", "opacity": 50 } ] }`,
    );
    expect(r.ok && r.value).toMatchObject({
      defaultsSupported: false,
      profiles: [{ guid: CMD, appearance: { opacity: 50 } }],
    });
  });

  it('reads an empty file as empty settings and refuses a broken one', () => {
    expect(readWindowsTerminal('').ok).toBe(true);
    const broken = readWindowsTerminal('{ "profiles": ');
    expect(broken).toMatchObject({ ok: false, kind: 'unprocessable' });
  });
});

describe('applyWindowsTerminalEdits', () => {
  it('sets defaults and profile keys and keeps every comment', () => {
    const out = apply([
      {
        op: 'set',
        target: { kind: 'defaults' },
        key: 'colorScheme',
        value: 'Catppuccin Mocha',
      },
      { op: 'set', target: { kind: 'defaults' }, key: 'font.size', value: 11 },
      // guids match case-insensitively
      {
        op: 'set',
        target: { kind: 'profile', guid: CMD.toUpperCase() },
        key: 'opacity',
        value: 85,
      },
    ]);
    expect(comments(out)).toEqual(comments(fixture));
    expect(comments(fixture)).toHaveLength(8);
    const r = readWindowsTerminal(out);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.defaults).toEqual({
      colorScheme: 'Catppuccin Mocha',
      'font.face': 'Cascadia Mono',
      'font.size': 11,
    });
    expect(r.value.profiles[1].appearance).toEqual({ opacity: 85 });
    // Keys td does not manage are untouched.
    const value = nodeValue(parseJsonc(out)) as Record<string, unknown>;
    const before = nodeValue(parseJsonc(fixture)) as Record<string, unknown>;
    for (const key of [
      'actions',
      'keybindings',
      'newTabMenu',
      'defaultProfile',
    ]) {
      expect(value[key]).toEqual(before[key]);
    }
  });

  it('unsets a nested key', () => {
    const out = apply([
      { op: 'unset', target: { kind: 'defaults' }, key: 'font.face' },
    ]);
    const r = readWindowsTerminal(out);
    expect(r.ok && r.value.defaults).toEqual({});
    expect(out).toContain('// Applies to every profile.');
  });

  it('edits, creates and removes schemes', () => {
    const edited = apply([
      {
        op: 'setScheme',
        name: 'Catppuccin Mocha',
        colors: { background: '#000000' },
      },
      {
        op: 'setScheme',
        name: 'Paper',
        colors: { background: '#FFFFFF', foreground: '#111' },
      },
    ]);
    const r = readWindowsTerminal(edited);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.schemes).toEqual([
      expect.objectContaining({
        name: 'Catppuccin Mocha',
        colors: expect.objectContaining({
          background: '#000000',
          black: '#45475A',
        }),
      }),
      { name: 'Paper', colors: { background: '#FFFFFF', foreground: '#111' } },
    ]);
    const removed = apply(
      [{ op: 'removeScheme', name: 'Catppuccin Mocha' }],
      edited,
    );
    const r2 = readWindowsTerminal(removed);
    expect(r2.ok && r2.value.schemes.map((s) => s.name)).toEqual(['Paper']);
  });

  it('creates profiles.defaults and schemes in a minimal file', () => {
    const out = apply(
      [
        {
          op: 'set',
          target: { kind: 'defaults' },
          key: 'useAcrylic',
          value: true,
        },
        { op: 'setScheme', name: 'One', colors: {} },
      ],
      '{}\n',
    );
    expect(nodeValue(parseJsonc(out))).toEqual({
      profiles: { defaults: { useAcrylic: true } },
      schemes: [{ name: 'One' }],
    });
  });

  it.each<[string, WindowsTerminalEdit, string]>([
    [
      'an unknown key',
      {
        op: 'set',
        target: { kind: 'defaults' },
        key: 'commandline' as never,
        value: 'x',
      },
      'invalid',
    ],
    [
      'a bad color',
      {
        op: 'set',
        target: { kind: 'defaults' },
        key: 'background',
        value: 'red',
      },
      'invalid',
    ],
    [
      'opacity out of range',
      { op: 'set', target: { kind: 'defaults' }, key: 'opacity', value: 101 },
      'invalid',
    ],
    [
      'a malformed guid',
      {
        op: 'set',
        target: { kind: 'profile', guid: 'abc' },
        key: 'opacity',
        value: 1,
      },
      'invalid',
    ],
    [
      'an unknown profile',
      {
        op: 'set',
        target: {
          kind: 'profile',
          guid: '{00000000-0000-0000-0000-000000000000}',
        },
        key: 'opacity',
        value: 1,
      },
      'notFound',
    ],
    ['an unknown scheme', { op: 'removeScheme', name: 'Nope' }, 'notFound'],
    [
      'a bad scheme color',
      { op: 'setScheme', name: 'X', colors: { red: '#12' } },
      'invalid',
    ],
    [
      'a control character',
      {
        op: 'set',
        target: { kind: 'defaults' },
        key: 'font.face',
        value: 'a\nb',
      },
      'invalid',
    ],
  ])('refuses %s', (_what, edit, kind) => {
    expect(applyWindowsTerminalEdits(fixture, [edit])).toMatchObject({
      ok: false,
      kind,
    });
  });

  it('refuses defaults in the bare list form and a duplicated guid', () => {
    const bare = `{ "profiles": [ { "guid": "${CMD}" }, { "guid": "${CMD}" } ] }`;
    expect(
      applyWindowsTerminalEdits(bare, [
        { op: 'set', target: { kind: 'defaults' }, key: 'opacity', value: 1 },
      ]),
    ).toMatchObject({ ok: false, kind: 'unprocessable' });
    expect(
      applyWindowsTerminalEdits(bare, [
        {
          op: 'set',
          target: { kind: 'profile', guid: CMD },
          key: 'opacity',
          value: 1,
        },
      ]),
    ).toMatchObject({
      ok: false,
      kind: 'unprocessable',
      error: expect.stringContaining('appears 2 times'),
    });
  });

  it('refuses a file that does not parse and an empty edit list', () => {
    expect(
      applyWindowsTerminalEdits('{ oops }', [
        { op: 'removeScheme', name: 'x' },
      ]),
    ).toMatchObject({ ok: false, kind: 'unprocessable' });
    expect(applyWindowsTerminalEdits(fixture, [])).toMatchObject({
      ok: false,
      kind: 'invalid',
    });
  });

  it('keeps CRLF line endings', () => {
    const crlf = fixture.replace(/\n/g, '\r\n');
    const out = apply(
      [
        {
          op: 'set',
          target: { kind: 'profile', guid: POWERSHELL },
          key: 'font.face',
          value: 'Iosevka',
        },
      ],
      crlf,
    );
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
  });
});

describe('appearance values', () => {
  it('has a validator for every key', () => {
    for (const spec of WT_APPEARANCE_KEYS) {
      const sample =
        spec.kind === 'boolean'
          ? true
          : spec.kind === 'color'
            ? '#ABCDEF'
            : spec.kind === 'enum'
              ? (spec.values as string[])[0]
              : spec.kind === 'string'
                ? spec.key === 'padding'
                  ? '8, 4'
                  : 'x'
                : (spec.min ?? 0);
      expect(appearanceValueError(spec.key, sample)).toBeNull();
    }
    expect(appearanceValueError('padding', '8 px')).toMatch(/numbers/);
    expect(appearanceValueError('font.size', 12.5)).toBeNull();
    expect(appearanceValueError('opacity', 12.5)).toMatch(/whole number/);
  });

  it('jsoncSyntaxError names the position', () => {
    expect(jsoncSyntaxError(fixture)).toBeNull();
    expect(jsoncSyntaxError('{\n  "a": }')).toBe(
      'line 2, column 8: expected a value',
    );
  });
});
