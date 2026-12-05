import { ALL_OS, RecordingRunner } from '@dev-toolchain/core';
import { catalog, catalogFor, getToolchain } from './catalog';
import { toolchainsName } from './index';
import { createInstallContext } from './install-context';
import { defaultsFor, optionsFor } from './options';
import { testPlatforms } from './testing/platforms';
import type { Choices } from './types';

const IDS = [
  'nvm-bun',
  'bun-tools',
  'go',
  'rust',
  'python',
  'pyenv',
  'java',
  'jenv',
  'flutter',
  'android',
  'cpp',
  'docker',
  'claude',
];

describe('catalog invariants', () => {
  it('exposes the package name', () => {
    expect(toolchainsName).toBe('@dev-toolchain/toolchains');
  });

  it('has exactly the bash script ids, in order', () => {
    expect(catalog.map((t) => t.id)).toEqual(IDS);
  });

  it('has labels and descriptions', () => {
    for (const t of catalog) {
      expect(t.label, t.id).toBeTruthy();
      expect(t.description, t.id).toBeTruthy();
    }
  });

  it('requires and addonImplies point at existing components and add-ons', () => {
    for (const t of catalog) {
      for (const r of t.requires ?? [])
        expect(getToolchain(r), `${t.id} requires ${r}`).toBeDefined();
      for (const [addon, target] of Object.entries(t.addonImplies ?? {})) {
        expect(getToolchain(target), `${t.id} ${addon}`).toBeDefined();
        const addons = t.options.find((o) => o.key === 'addons');
        const known =
          addons?.kind === 'multi' &&
          addons.choices.some((c) => c.value === addon);
        expect(known, `${t.id} ${addon}`).toBe(true);
      }
    }
  });

  it('options are well formed: unique keys, defaults within choices', () => {
    for (const t of catalog) {
      const keys = t.options.map((o) => o.key);
      expect(new Set(keys).size, t.id).toBe(keys.length);
      for (const o of t.options) {
        const where = `${t.id}.${o.key}`;
        expect(o.key, where).toMatch(/^[a-z][a-z0-9-]*$/);
        if (o.kind === 'confirm') {
          expect(typeof o.default, where).toBe('boolean');
          continue;
        }
        const values = o.choices.map((c) => c.value);
        expect(values.length, where).toBeGreaterThanOrEqual(1);
        expect(new Set(values).size, where).toBe(values.length);
        for (const v of values) expect(v, where).not.toMatch(/[,=\s]/);
        if (o.kind === 'select') {
          expect(values, where).toContain(o.default);
        } else {
          for (const d of o.default) expect(values, where).toContain(d);
          expect(o.default.length, where).toBeGreaterThanOrEqual(o.min ?? 0);
        }
      }
    }
  });

  it('add-ons are a multi option with at most 3 choices', () => {
    for (const t of catalog) {
      const addons = t.options.find((o) => o.key === 'addons');
      if (!addons) continue;
      expect(addons.kind, t.id).toBe('multi');
      if (addons.kind === 'multi')
        expect(addons.choices.length, t.id).toBeLessThanOrEqual(3);
    }
  });

  it('platforms are exactly the OSes with an installer', () => {
    for (const t of catalog) {
      expect(t.platforms.length, t.id).toBeGreaterThan(0);
      expect(t.platforms, t.id).toEqual(
        ALL_OS.filter((os) => t.installers[os]),
      );
    }
    expect(catalogFor('linux').map((t) => t.id)).toEqual(IDS);
  });

  it('every option still works on every platform of its toolchain', () => {
    for (const t of catalog) {
      for (const o of t.options) {
        for (const os of o.platforms ?? []) expect(ALL_OS, t.id).toContain(os);
        if (o.kind === 'confirm') continue;
        for (const c of o.choices)
          for (const os of c.platforms ?? [])
            expect(ALL_OS, `${t.id}.${o.key}`).toContain(os);
      }
      for (const os of t.platforms) {
        const defaults = defaultsFor(t, os);
        for (const o of optionsFor(t, os)) {
          const where = `${t.id}.${o.key} on ${os}`;
          if (o.kind === 'confirm') continue;
          expect(o.choices.length, where).toBeGreaterThan(0);
          if (o.kind === 'select')
            expect(
              o.choices.map((c) => c.value),
              where,
            ).toContain(defaults[o.key]);
          else
            expect(
              (defaults[o.key] as string[]).length,
              where,
            ).toBeGreaterThanOrEqual(o.min ?? 0);
        }
      }
    }
  });

  it('requires and add-on targets exist wherever the toolchain runs', () => {
    for (const t of catalog) {
      for (const os of t.platforms) {
        for (const req of t.requires ?? [])
          expect(getToolchain(req)?.platforms, `${t.id} -> ${req}`).toContain(
            os,
          );
        const addons = optionsFor(t, os).find((o) => o.key === 'addons');
        const offered =
          addons && addons.kind === 'multi'
            ? addons.choices.map((c) => c.value)
            : [];
        for (const [addon, target] of Object.entries(t.addonImplies ?? {})) {
          if (!offered.includes(addon)) continue;
          expect(
            getToolchain(target)?.platforms,
            `${t.id} add-on ${addon} on ${os}`,
          ).toContain(os);
        }
      }
    }
  });

  it('needsAdmin matches the root steps of every Windows installer', async () => {
    const logger = {
      log: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    };
    for (const t of catalogFor('windows')) {
      const options = optionsFor(t, 'windows');
      const addons = options.find((o) => o.key === 'addons');
      const combos: Choices[] = [defaultsFor(t, 'windows')];
      if (addons?.kind === 'multi')
        combos.push(
          { ...defaultsFor(t, 'windows'), addons: [] },
          {
            ...defaultsFor(t, 'windows'),
            addons: addons.choices.map((c) => c.value),
          },
        );
      for (const choices of combos) {
        const runner = new RecordingRunner();
        const ic = createInstallContext({
          runner,
          ctx: { isRoot: true, user: 'alice', home: 'C:\\Users\\alice' },
          platform: testPlatforms.windows,
          logger,
          yes: true,
          fetch: (async () => {
            throw new Error('offline');
          }) as typeof fetch,
          exists: () => false,
          listDir: () => [],
        });
        await t.install(ic, choices);
        const usesRoot = runner.calls.some((c) => c.as === 'root');
        expect(
          t.needsAdmin('windows', choices),
          `${t.id} ${JSON.stringify(choices)}`,
        ).toBe(usesRoot);
      }
    }
  });

  it('getToolchain finds by id', () => {
    expect(getToolchain('go')?.label).toBe('Go');
    expect(getToolchain('nope')).toBeUndefined();
  });
});
