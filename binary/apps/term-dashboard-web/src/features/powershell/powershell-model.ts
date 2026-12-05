import {
  PSREADLINE_BELL_STYLES,
  PSREADLINE_EDIT_MODES,
  PSREADLINE_PREDICTION_SOURCES,
  type PowerShellBlockModel,
  type PSReadLineOptions,
} from '@dev-toolchain/term-config';
import type { FieldDescriptor, FieldValue } from '../schema-form/types';

/** The choice that leaves a PSReadLine option out of the block. */
export const DEFAULT_CHOICE = 'default';

type PSReadLineKey = keyof PSReadLineOptions;

/** Form fields of the PSReadLine section; `default` means "not set". */
export const PSREADLINE_FIELDS: readonly (FieldDescriptor & {
  id: PSReadLineKey;
})[] = [
  {
    id: 'editMode',
    label: 'Edit mode',
    kind: 'enum',
    options: [DEFAULT_CHOICE, ...PSREADLINE_EDIT_MODES],
    summary: 'Key bindings for line editing.',
  },
  {
    id: 'predictionSource',
    label: 'Prediction',
    kind: 'enum',
    options: [DEFAULT_CHOICE, ...PSREADLINE_PREDICTION_SOURCES],
    summary:
      'Suggestions from history while typing. PSReadLine 2.1 or newer (PowerShell 7); Windows PowerShell 5.1 skips it.',
  },
  {
    id: 'historyNoDuplicates',
    label: 'No duplicate history',
    kind: 'enum',
    options: [DEFAULT_CHOICE, 'on', 'off'],
    summary: 'Keep only the latest of repeated commands in history.',
  },
  {
    id: 'bellStyle',
    label: 'Bell',
    kind: 'enum',
    options: [DEFAULT_CHOICE, ...PSREADLINE_BELL_STYLES],
    summary: 'What happens on an error or an impossible key.',
  },
];

/** The form value of a PSReadLine option. */
export function psReadLineValue(
  o: PSReadLineOptions,
  key: PSReadLineKey,
): string {
  const v = o[key];
  if (v === undefined) return DEFAULT_CHOICE;
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  return v;
}

/** Options with `key` set from its form value (`default` removes it). */
export function withPSReadLine(
  o: PSReadLineOptions,
  key: PSReadLineKey,
  value: FieldValue,
): PSReadLineOptions {
  const next: PSReadLineOptions = { ...o };
  delete next[key];
  if (value === DEFAULT_CHOICE || value === '') return next;
  if (key === 'historyNoDuplicates') {
    next.historyNoDuplicates = value === 'on';
  } else {
    (next as Record<string, unknown>)[key] = value;
  }
  return next;
}

/** A model in one canonical form, so drafts compare equal to the saved one. */
export function normalizePowerShellModel(
  m: PowerShellBlockModel,
): PowerShellBlockModel {
  const out: PowerShellBlockModel = {
    aliases: m.aliases,
    env: m.env,
    psReadLine: Object.fromEntries(
      Object.entries(m.psReadLine)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)),
    ) as PSReadLineOptions,
  };
  if (m.prompt !== undefined && m.prompt !== '') out.prompt = m.prompt;
  if (m.extra && m.extra.length > 0) out.extra = m.extra;
  return out;
}
