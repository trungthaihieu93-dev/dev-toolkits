import {
  WT_APPEARANCE_KEYS,
  type WindowsTerminalView,
} from '@dev-toolchain/term-config';
import {
  computeEdits,
  emptyDrafts,
  fieldOf,
  initialValue,
  toJson,
} from './windows-terminal-edits';

const GUID = '{0caa0dad-35be-5f56-a8ff-afceeeaa6101}';

const view: WindowsTerminalView = {
  fileId: 'windows-terminal',
  label: 'Windows Terminal',
  path: 'C:\\settings.json',
  exists: true,
  mtimeMs: 1,
  defaultsSupported: true,
  defaults: { 'font.face': 'Cascadia Mono', opacity: 90 },
  profiles: [
    {
      guid: GUID,
      name: 'cmd',
      hidden: false,
      source: null,
      appearance: { useAcrylic: true },
    },
  ],
  schemes: [
    { name: 'One', colors: { background: '#000000', foreground: '#FFFFFF' } },
    { name: 'Two', colors: { background: '#111111' } },
  ],
};

describe('computeEdits', () => {
  it('has nothing to do for untouched drafts', () => {
    expect(computeEdits(view, emptyDrafts())).toEqual([]);
    expect(
      computeEdits(view, {
        targets: { defaults: { ...view.defaults } },
        schemes: [...view.schemes],
      }),
    ).toEqual([]);
  });

  it('sets changed and added keys, and unsets removed ones', () => {
    const edits = computeEdits(view, {
      targets: {
        defaults: { 'font.face': 'Iosevka', 'font.size': 11 },
        [GUID]: {},
      },
      schemes: null,
    });
    expect(edits).toEqual([
      {
        op: 'set',
        target: { kind: 'defaults' },
        key: 'font.face',
        value: 'Iosevka',
      },
      { op: 'unset', target: { kind: 'defaults' }, key: 'opacity' },
      { op: 'set', target: { kind: 'defaults' }, key: 'font.size', value: 11 },
      {
        op: 'unset',
        target: { kind: 'profile', guid: GUID },
        key: 'useAcrylic',
      },
    ]);
  });

  it('creates, changes and removes schemes', () => {
    const edits = computeEdits(view, {
      targets: {},
      schemes: [
        {
          name: 'One',
          colors: { background: '#000000', foreground: '#EEEEEE' },
        },
        { name: 'Three', colors: { red: '#FF0000' } },
      ],
    });
    expect(edits).toEqual([
      { op: 'setScheme', name: 'One', colors: { foreground: '#EEEEEE' } },
      { op: 'setScheme', name: 'Three', colors: { red: '#FF0000' } },
      { op: 'removeScheme', name: 'Two' },
    ]);
  });
});

describe('fields', () => {
  it('maps every appearance key to a form field with a valid start value', () => {
    for (const spec of WT_APPEARANCE_KEYS) {
      expect(fieldOf(spec).label).toBe(spec.label);
      expect(initialValue(spec)).not.toBeUndefined();
    }
    const color = WT_APPEARANCE_KEYS.find((s) => s.key === 'background');
    expect(toJson(color as never, 'a1b2c3')).toBe('#a1b2c3');
  });
});
