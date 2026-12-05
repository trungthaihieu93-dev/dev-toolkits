import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  appendJsonc,
  findNode,
  nodeValue,
  parseJsonc,
  removeJsonc,
  setJsonc,
} from './jsonc';

const fixture = readFileSync(
  join(__dirname, '..', '__fixtures__', 'windows-terminal-settings.jsonc.txt'),
  'utf8',
);

/** Lines of `after` that are not in `before` (and the reverse). */
function lineDiff(before: string, after: string) {
  const a = before.split('\n');
  const b = after.split('\n');
  return {
    added: b.filter((l) => !a.includes(l)),
    removed: a.filter((l) => !b.includes(l)),
  };
}

describe('parseJsonc', () => {
  it('reads comments, a trailing comma and a byte order mark', () => {
    const text =
      '\uFEFF// top\n{ /* a */ "a": [1, 2,], "b": { "c": null, }, // end\n "d": "x\\"y" }';
    expect(nodeValue(parseJsonc(text))).toEqual({
      a: [1, 2],
      b: { c: null },
      d: 'x"y',
    });
  });

  it('reads the Windows Terminal fixture', () => {
    const root = parseJsonc(fixture);
    expect(
      nodeValue(findNode(root, ['profiles', 'defaults']) as never),
    ).toEqual({ font: { face: 'Cascadia Mono' } });
    expect(
      nodeValue(findNode(root, ['profiles', 'list', 1, 'name']) as never),
    ).toBe('Command Prompt');
  });

  it.each([
    ['{"a": 1', 'line 1, column 8: expected , or }'],
    ['{"a": 1} x', 'line 1, column 10: unexpected text after the end'],
    ['{\n  /* open', 'line 2, column 3: unclosed /* comment'],
    ['{"a": tru}', 'line 1, column 7: expected a value'],
    ['{"a": "x\ny"}', 'line 1, column 9: line break inside a string'],
    ['', 'line 1, column 1: unexpected end of file'],
  ])('reports %j with its position', (text, message) => {
    expect(() => parseJsonc(text)).toThrow(message);
  });

  it('refuses a document nested too deeply', () => {
    expect(() => parseJsonc('['.repeat(200) + ']'.repeat(200))).toThrow(
      'nested too deeply',
    );
  });
});

describe('setJsonc', () => {
  it('replaces one value and leaves every other byte alone', () => {
    const out = setJsonc(fixture, ['copyOnSelect'], true);
    expect(lineDiff(fixture, out)).toEqual({
      added: ['    "copyOnSelect": true,'],
      removed: ['    "copyOnSelect": false,'],
    });
  });

  it('inserts a new key on its own line with the sibling indentation', () => {
    const out = setJsonc(fixture, ['profiles', 'defaults', 'opacity'], 90);
    expect(out).toContain(
      '                "face": "Cascadia Mono"\n            },\n            "opacity": 90\n        },\n',
    );
    expect(out.length - fixture.length).toBe(
      ',\n            "opacity": 90'.length,
    );
    expect(out).toContain('// Applies to every profile.');
    expect(nodeValue(parseJsonc(out))).toMatchObject({
      profiles: { defaults: { opacity: 90, font: { face: 'Cascadia Mono' } } },
    });
  });

  it('keeps a line comment after the member it follows', () => {
    const out = setJsonc(fixture, ['profiles', 'list', 1, 'opacity'], 80);
    expect(out).toContain(
      '"name": "Command Prompt", // the classic shell\n                "opacity": 80\n',
    );
    parseJsonc(out);
  });

  it('creates missing objects on the way', () => {
    const out = setJsonc(fixture, ['profiles', 'list', 0, 'font', 'size'], 11);
    expect(
      nodeValue(findNode(parseJsonc(out), ['profiles', 'list', 0]) as never),
    ).toMatchObject({ font: { size: 11 } });
    expect(out).toContain(
      '"name": "Windows PowerShell",\n                "font": {\n                    "size": 11\n                }\n',
    );
  });

  it('keeps the trailing-comma style of a list that uses it', () => {
    const out = setJsonc('{\n  "a": 1,\n}\n', ['b'], 2);
    expect(out).toBe('{\n  "a": 1,\n  "b": 2,\n}\n');
  });

  it('inserts inline into an object written on one line', () => {
    expect(setJsonc('{ "a": 1 }', ['b'], 'x')).toBe('{ "a": 1, "b": "x" }');
  });

  it('fills an empty object', () => {
    expect(setJsonc('{\n  "a": {}\n}', ['a', 'b'], true)).toBe(
      '{\n  "a": {\n    "b": true\n  }\n}',
    );
  });

  it('replaces a value that is not an object where one is needed', () => {
    expect(setJsonc('{ "font": "x" }', ['font', 'face'], 'Iosevka')).toBe(
      '{ "font": {\n    "face": "Iosevka"\n} }',
    );
  });

  it('keeps CRLF line endings', () => {
    const crlf = fixture.replace(/\n/g, '\r\n');
    const out = setJsonc(crlf, ['profiles', 'defaults', 'opacity'], 90);
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    expect(out).toContain('},\r\n            "opacity": 90\r\n');
  });

  it('keeps a byte order mark', () => {
    expect(setJsonc('\uFEFF{"a": 1}', ['a'], 2)).toBe('\uFEFF{"a": 2}');
  });
});

describe('removeJsonc', () => {
  it('removes a member and its line', () => {
    const out = removeJsonc(fixture, ['copyFormatting']);
    expect(lineDiff(fixture, out)).toEqual({
      added: [],
      removed: ['    "copyFormatting": "none",'],
    });
  });

  it('drops the comma left dangling by removing the last member', () => {
    expect(removeJsonc('{\n  "a": 1,\n  "b": 2\n}', ['b'])).toBe(
      '{\n  "a": 1\n}',
    );
  });

  it('removes inline members', () => {
    expect(removeJsonc('{ "a": 1, "b": 2 }', ['a'])).toBe('{ "b": 2 }');
    expect(removeJsonc('{ "a": 1, "b": 2 }', ['b'])).toBe('{ "a": 1 }');
    expect(removeJsonc('{ "a": 1 }', ['a'])).toBe('{  }');
  });

  it('removes every repeat of a key and leaves a missing one alone', () => {
    expect(removeJsonc('{ "a": 1, "a": 2, "b": 3 }', ['a'])).toBe('{ "b": 3 }');
    expect(removeJsonc(fixture, ['nope', 'deeper'])).toBe(fixture);
  });

  it('removes an array item', () => {
    const out = removeJsonc(fixture, ['profiles', 'list', 2]);
    const list = nodeValue(
      findNode(parseJsonc(out), ['profiles', 'list']) as never,
    ) as unknown[];
    expect(list).toHaveLength(2);
  });
});

describe('appendJsonc', () => {
  it('appends an item to a multi-line array', () => {
    const out = appendJsonc(fixture, ['schemes'], { name: 'Mono' });
    const schemes = nodeValue(
      findNode(parseJsonc(out), ['schemes']) as never,
    ) as { name: string }[];
    expect(schemes.map((s) => s.name)).toEqual(['Catppuccin Mocha', 'Mono']);
    expect(out).toContain(
      '        },\n        {\n            "name": "Mono"\n        }\n    ],',
    );
  });

  it('refuses a path that is not an array', () => {
    expect(() => appendJsonc(fixture, ['profiles'], 1)).toThrow(
      'is not an array',
    );
  });
});
