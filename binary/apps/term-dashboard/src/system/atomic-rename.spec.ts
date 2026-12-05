import { renameReplacing, RENAME_BACKOFF_MS } from './atomic-rename';

const busy = () =>
  Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });

describe('renameReplacing', () => {
  it('retries a locked target on Windows with growing waits', async () => {
    let calls = 0;
    const waits: number[] = [];
    await renameReplacing(
      'a',
      'b',
      'win32',
      async (ms) => waits.push(ms),
      async () => {
        if (++calls < 3) throw busy();
      },
    );
    expect(calls).toBe(3);
    expect(waits).toEqual([20, 50]);
  });

  it('gives up after the last wait with the error', async () => {
    const waits: number[] = [];
    await expect(
      renameReplacing(
        'a',
        'b',
        'win32',
        async (ms) => waits.push(ms),
        async () => {
          throw busy();
        },
      ),
    ).rejects.toThrow('EBUSY');
    expect(waits).toEqual([...RENAME_BACKOFF_MS]);
  });

  it('never retries elsewhere, or for other errors', async () => {
    const rename = vi.fn(async () => {
      throw busy();
    });
    await expect(
      renameReplacing('a', 'b', 'linux', async () => undefined, rename),
    ).rejects.toThrow('EBUSY');
    expect(rename).toHaveBeenCalledOnce();
    const missing = vi.fn(async () => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });
    await expect(
      renameReplacing('a', 'b', 'win32', async () => undefined, missing),
    ).rejects.toThrow('ENOENT');
    expect(missing).toHaveBeenCalledOnce();
  });
});
