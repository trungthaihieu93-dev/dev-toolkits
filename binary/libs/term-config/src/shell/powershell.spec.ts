import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  powershellArgs,
  powershellHost,
  powershellSyntaxErrors,
} from '@dev-toolchain/core';
import type { PowerShellBlockModel } from '../api';
import { findBlock, MAIN_BLOCK } from './managed-block';
import { BLOCK_HEADER } from './model';
import {
  analyzePowerShellFile,
  applyPowerShellModel,
  emptyPowerShellModel,
  parsePowerShellBlock,
  psSingleQuote,
  psUnquote,
  renderPowerShellBlock,
  validatePowerShellModel,
} from './powershell';

const HOSTILE = [
  "it's",
  '\u2018curly\u2019 \u201A\u201B',
  '$(Remove-Item C:\\ -Recurse)',
  '`n`0 ${env:PATH} @args',
  '; exit 1',
  '',
];

const full: PowerShellBlockModel = {
  aliases: [
    { name: 'gs', command: 'git status' },
    { name: 'll', command: 'Get-ChildItem -Force | Where-Object { $_.Name }' },
  ],
  env: HOSTILE.map((value, i) => ({ name: `TD_VAR_${i}`, value })),
  prompt: '"PS $($PWD.Path)> "',
  psReadLine: {
    editMode: 'Emacs',
    predictionSource: 'History',
    historyNoDuplicates: true,
    bellStyle: 'None',
  },
};

describe('PowerShell quoting', () => {
  it.each(HOSTILE)('round-trips %j', (value) => {
    expect(psUnquote(psSingleQuote(value))).toBe(value);
  });

  it('refuses text that is not one whole quoted string', () => {
    expect(psUnquote("'a' + 'b'")).toBeNull();
    expect(psUnquote("'open")).toBeNull();
    expect(psUnquote('plain')).toBeNull();
  });
});

describe('PowerShell block model', () => {
  it('parses back exactly what it renders', () => {
    expect(parsePowerShellBlock(renderPowerShellBlock(full))).toEqual(full);
  });

  it('keeps unknown lines in extra, in order', () => {
    const body = [
      BLOCK_HEADER,
      "$env:A = 'x'",
      'Import-Module posh-git',
      "$env:B = 'not closed",
      'function prompt { "a" }',
      'function prompt { "second" }',
    ].join('\n');
    expect(parsePowerShellBlock(body)).toEqual({
      aliases: [],
      env: [{ name: 'A', value: 'x' }],
      prompt: '"a"',
      psReadLine: {},
      extra: [
        'Import-Module posh-git',
        "$env:B = 'not closed",
        'function prompt { "second" }',
      ],
    });
  });

  it.each<[string, Partial<PowerShellBlockModel>, string]>([
    [
      'a bad alias name',
      { aliases: [{ name: 'a b', command: 'x' }] },
      'invalid alias name',
    ],
    [
      'a duplicate alias (any case)',
      {
        aliases: [
          { name: 'gs', command: 'x' },
          { name: 'GS', command: 'y' },
        ],
      },
      'defined twice',
    ],
    [
      'an alias named prompt',
      { aliases: [{ name: 'prompt', command: 'x' }] },
      'Prompt field',
    ],
    ['an empty alias', { aliases: [{ name: 'a', command: ' ' }] }, 'is empty'],
    [
      'a multi-line alias',
      { aliases: [{ name: 'a', command: 'x\ny' }] },
      'one line',
    ],
    [
      'an alias that escapes its function',
      { aliases: [{ name: 'a', command: 'x }; Remove-Item y; function z {' }] },
      'unbalanced',
    ],
    [
      'a bad variable name',
      { env: [{ name: 'A-B', value: '' }] },
      'invalid variable name',
    ],
    [
      'a multi-line value',
      { env: [{ name: 'A', value: 'a\r\nb' }] },
      'one line',
    ],
    ['an unbalanced prompt', { prompt: '"x" }' }, 'unbalanced'],
    [
      'an unknown edit mode',
      { psReadLine: { editMode: 'Nano' as never } },
      'edit mode',
    ],
    [
      'a marker in an extra line',
      { extra: ['# <<< term-dashboard <<<'] },
      'block marker',
    ],
  ])('refuses %s', (_what, patch, message) => {
    const errors = validatePowerShellModel({
      ...emptyPowerShellModel(),
      ...patch,
    });
    expect(errors.join('; ')).toContain(message);
  });
});

describe('applyPowerShellModel', () => {
  it('appends the block to a profile and keeps the rest', () => {
    const before = '# my profile\r\nSet-Location ~\r\n';
    const r = applyPowerShellModel(before, full);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.startsWith(before)).toBe(true);
    expect(r.value.replace(/\r\n/g, '')).not.toContain('\n');
    const analysis = analyzePowerShellFile(r.value);
    expect(analysis.model).toEqual(full);
    expect(analysis.block).toEqual({
      name: MAIN_BLOCK,
      present: true,
      startLine: 4,
      // marker, header, env, aliases, prompt, PSReadLine, prediction, marker
      endLine: 4 + 1 + HOSTILE.length + 2 + 1 + 1 + 1 + 1,
    });
  });

  it('replaces an existing block and removes it for an empty model', () => {
    const first = applyPowerShellModel('', full);
    if (!first.ok) throw new Error(first.error);
    const second = applyPowerShellModel(first.value, {
      ...emptyPowerShellModel(),
      env: [{ name: 'EDITOR', value: 'code' }],
    });
    if (!second.ok) throw new Error(second.error);
    expect(second.value).toBe(
      `# >>> term-dashboard >>>\n${BLOCK_HEADER}\n$env:EDITOR = 'code'\n# <<< term-dashboard <<<\n`,
    );
    const removed = applyPowerShellModel(second.value, emptyPowerShellModel());
    expect(removed).toEqual({ ok: true, value: '' });
  });

  it('keeps a byte order mark when the block is the first line', () => {
    const first = applyPowerShellModel('\uFEFF', full);
    if (!first.ok) throw new Error(first.error);
    expect(first.value.startsWith('\uFEFF# >>> term-dashboard >>>\n')).toBe(
      true,
    );
    const second = applyPowerShellModel(first.value, {
      ...full,
      prompt: '"> "',
    });
    if (!second.ok) throw new Error(second.error);
    expect(second.value.startsWith('\uFEFF# >>> term-dashboard >>>\n')).toBe(
      true,
    );
    expect(analyzePowerShellFile(second.value).model?.prompt).toBe('"> "');
  });

  it('refuses duplicate markers and reports them as a model error', () => {
    const text =
      '# >>> term-dashboard >>>\n# >>> term-dashboard >>>\n# <<< term-dashboard <<<\n';
    expect(applyPowerShellModel(text, full).ok).toBe(false);
    expect(analyzePowerShellFile(text)).toMatchObject({
      model: null,
      modelError: expect.stringContaining('duplicate'),
    });
    expect(findBlock(text, MAIN_BLOCK).ok).toBe(false);
  });
});

const host = powershellHost() ?? null;

describe.runIf(host !== null)('the rendered block in PowerShell', () => {
  it('parses without errors', () => {
    const r = applyPowerShellModel('', full);
    if (!r.ok) throw new Error(r.error);
    expect(powershellSyntaxErrors(r.value, host)).toEqual([]);
  });

  it('assigns every hostile value literally when dot-sourced', () => {
    const r = applyPowerShellModel('', full);
    if (!r.ok) throw new Error(r.error);
    const dir = mkdtempSync(join(tmpdir(), 'td-ps-'));
    try {
      const file = join(dir, 'profile.ps1');
      writeFileSync(file, `\uFEFF${r.value}`, 'utf8');
      const script = [
        "$ProgressPreference = 'SilentlyContinue'",
        '. $env:TD_PROFILE',
        `$names = 0..${HOSTILE.length - 1} | ForEach-Object { "TD_VAR_$_" }`,
        '$values = $names | ForEach-Object { [Environment]::GetEnvironmentVariable($_) }',
        "ConvertTo-Json -Compress -InputObject @($values | ForEach-Object { if ($null -eq $_) { '' } else { $_ } })",
      ].join('\n');
      const res = spawnSync(host as string, powershellArgs(script), {
        encoding: 'utf8',
        env: { ...process.env, TD_PROFILE: file },
      });
      expect(res.stderr).toBe('');
      // An empty value unsets the variable in PowerShell; it reads back as ''.
      expect(JSON.parse(res.stdout)).toEqual(HOSTILE);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
