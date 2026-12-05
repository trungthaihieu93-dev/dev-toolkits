import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createActivityBus } from '../exec/activity-bus';
import {
  ProcessCommandRunner,
  RecordingCommandRunner,
} from '../exec/command-runner';
import { createSandbox } from '../testing/sandbox';
import { findExecutable, resolveDirs } from './environment';
import { parseWindowsIdentity, processIdentity } from './identity';
import { currentPlatform } from './platform';

describe('parseWindowsIdentity', () => {
  it('reads the SID, the elevation and the Documents folder', () => {
    expect(
      parseWindowsIdentity(
        '{"sid":"S-1-5-21-1-2-3-1001","elevated":false,"documents":"C:\\\\Users\\\\u\\\\OneDrive\\\\Documents"}\r\n',
      ),
    ).toEqual({
      owner: 'S-1-5-21-1-2-3-1001',
      uid: null,
      privileged: false,
      documents: 'C:\\Users\\u\\OneDrive\\Documents',
    });
  });

  it('leaves an empty or relative Documents unknown', () => {
    expect(
      parseWindowsIdentity(
        '{"sid":"S-1-5-21-9","elevated":true,"documents":""}',
      ).documents,
    ).toBeNull();
    expect(
      parseWindowsIdentity(
        '{"sid":"S-1-5-21-9","elevated":true,"documents":"Docs"}',
      ).documents,
    ).toBeNull();
  });

  it('refuses output without a SID or an elevation flag', () => {
    expect(() => parseWindowsIdentity('oops')).toThrow('identity');
    expect(() => parseWindowsIdentity('{"sid":"x","elevated":false}')).toThrow(
      'SID',
    );
    expect(() => parseWindowsIdentity('{"sid":"S-1-5-21-9"}')).toThrow(
      'elevated',
    );
  });
});

describe('processIdentity', () => {
  it('fails on Windows when PowerShell fails, so td never starts blind', async () => {
    const runner = new RecordingCommandRunner(() => ({
      code: 1,
      stderr: 'no',
    }));
    await expect(processIdentity('windows', runner)).rejects.toThrow();
  });

  it('answers for this machine', async () => {
    const platform = currentPlatform();
    const me = await processIdentity(
      platform,
      new ProcessCommandRunner(createActivityBus()),
    );
    if (platform === 'windows') {
      expect(me.owner).toMatch(/^S-1-5-/);
      expect(me.uid).toBeNull();
    } else {
      expect(me.owner).toBe(String(process.getuid?.()));
      expect(me.documents).toBeNull();
    }
  }, 30_000);
});

describe('resolveDirs and findExecutable', () => {
  it('puts settings and backups in %APPDATA% on Windows', () => {
    const dirs = resolveDirs(
      { APPDATA: join('/x', 'Roaming'), LOCALAPPDATA: join('/x', 'Local') },
      '/x',
      { platform: 'windows', documents: join('/x', 'Docs') },
    );
    expect(dirs).toMatchObject({
      platform: 'windows',
      configHome: join('/x', 'Roaming'),
      backups: join('/x', 'Roaming', 'term-dashboard', 'backups'),
      localAppData: join('/x', 'Local'),
      documents: join('/x', 'Docs'),
      dataDirs: [],
    });
  });

  it('finds an executable by absolute path and on PATH, never a folder', async () => {
    const sbx = await createSandbox('td-env-');
    try {
      const bin = join(sbx.root, 'bin');
      await mkdir(join(bin, 'tool-dir'), { recursive: true });
      const name = process.platform === 'win32' ? 'tool.exe' : 'tool';
      await writeFile(join(bin, name), '', { mode: 0o755 });
      const env = { PATH: bin, PATHEXT: '.EXE;.CMD' };
      expect(await findExecutable(join(bin, name), env)).toBe(join(bin, name));
      // A bare name finds tool.exe through PATHEXT on Windows.
      expect(await findExecutable('tool', env)).toBe(join(bin, name));
      expect(await findExecutable('tool-dir', env)).toBeNull();
      expect(await findExecutable('missing', env)).toBeNull();
    } finally {
      await sbx.cleanup();
    }
  });
});
