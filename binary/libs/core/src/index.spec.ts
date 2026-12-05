import { coreName } from './index';

describe('@dev-toolchain/core', () => {
  it('exposes its package name', () => {
    expect(coreName).toBe('@dev-toolchain/core');
  });
});
