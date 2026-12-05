import {
  WT_SCHEME_COLORS,
  type JsonValue,
  type WindowsTerminalAppearanceKey,
  type WindowsTerminalEdit,
  type WindowsTerminalKeySpec,
  type WindowsTerminalSchemeView,
  type WindowsTerminalTarget,
  type WindowsTerminalView,
} from '@dev-toolchain/term-config';
import type { FieldDescriptor, FieldValue } from '../schema-form/types';

export type Appearance = Partial<
  Record<WindowsTerminalAppearanceKey, JsonValue>
>;

/** `defaults`, or a profile guid. */
export type TargetKey = 'defaults' | string;

export interface Drafts {
  /** Edited targets only; an untouched target has no entry. */
  targets: Record<TargetKey, Appearance>;
  /** The whole scheme list, once a scheme was touched. */
  schemes: WindowsTerminalSchemeView[] | null;
}

export const emptyDrafts = (): Drafts => ({ targets: {}, schemes: null });

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export function targetOf(key: TargetKey): WindowsTerminalTarget {
  return key === 'defaults'
    ? { kind: 'defaults' }
    : { kind: 'profile', guid: key };
}

/** The saved appearance of a target. */
export function savedAppearance(
  view: WindowsTerminalView,
  key: TargetKey,
): Appearance {
  if (key === 'defaults') return view.defaults;
  return view.profiles.find((p) => p.guid === key)?.appearance ?? {};
}

/** The edits that turn the saved file into the drafts. */
export function computeEdits(
  view: WindowsTerminalView,
  drafts: Drafts,
): WindowsTerminalEdit[] {
  const edits: WindowsTerminalEdit[] = [];
  for (const [key, draft] of Object.entries(drafts.targets)) {
    const saved = savedAppearance(view, key);
    const target = targetOf(key);
    const names = new Set([...Object.keys(saved), ...Object.keys(draft)]);
    for (const name of names as Set<WindowsTerminalAppearanceKey>) {
      if (name in draft) {
        if (!same(draft[name], saved[name])) {
          edits.push({
            op: 'set',
            target,
            key: name,
            value: draft[name] as JsonValue,
          });
        }
      } else if (name in saved) {
        edits.push({ op: 'unset', target, key: name });
      }
    }
  }
  if (drafts.schemes) {
    for (const scheme of drafts.schemes) {
      const saved = view.schemes.find((s) => s.name === scheme.name);
      if (!saved) {
        edits.push({
          op: 'setScheme',
          name: scheme.name,
          colors: scheme.colors,
        });
        continue;
      }
      const changed: WindowsTerminalSchemeView['colors'] = {};
      for (const c of WT_SCHEME_COLORS) {
        const v = scheme.colors[c];
        if (v !== undefined && v !== saved.colors[c]) changed[c] = v;
      }
      if (Object.keys(changed).length > 0) {
        edits.push({ op: 'setScheme', name: scheme.name, colors: changed });
      }
    }
    for (const saved of view.schemes) {
      if (!drafts.schemes.some((s) => s.name === saved.name)) {
        edits.push({ op: 'removeScheme', name: saved.name });
      }
    }
  }
  return edits;
}

/** Form field for an appearance key. */
export function fieldOf(spec: WindowsTerminalKeySpec): FieldDescriptor {
  const base = { id: spec.key, label: spec.label, summary: spec.doc };
  switch (spec.kind) {
    case 'boolean':
      return { ...base, kind: 'bool' };
    case 'color':
      return { ...base, kind: 'color' };
    case 'enum':
      return { ...base, kind: 'enum', options: [...(spec.values ?? [])] };
    case 'number':
    case 'integer':
      return {
        ...base,
        kind: 'number',
        min: spec.min,
        max: spec.max,
        integer: spec.kind === 'integer',
        step: spec.kind === 'integer' ? 1 : spec.max === 1 ? 0.05 : 0.5,
      };
    case 'string':
      return { ...base, kind: 'text' };
  }
}

/** A starting value for a newly added key. */
export function initialValue(spec: WindowsTerminalKeySpec): JsonValue {
  switch (spec.kind) {
    case 'boolean':
      return false;
    case 'color':
      return '#000000';
    case 'enum':
      return spec.values?.[0] ?? '';
    case 'number':
    case 'integer':
      return spec.key === 'font.size' ? 12 : (spec.max ?? 0);
    case 'string':
      return '';
  }
}

/** A form value as settings.json stores it (`#` added to bare hex colors). */
export function toJson(spec: WindowsTerminalKeySpec, v: FieldValue): JsonValue {
  if (
    spec.kind === 'color' &&
    typeof v === 'string' &&
    /^[0-9a-f]{6}$/i.test(v)
  ) {
    return `#${v}`;
  }
  return v as JsonValue;
}

export function toField(v: JsonValue | undefined): FieldValue {
  return typeof v === 'string' ||
    typeof v === 'number' ||
    typeof v === 'boolean'
    ? v
    : '';
}
