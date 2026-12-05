import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/libs/term-config',
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    name: 'term-config',
    watch: false,
    // Specs that spawn PowerShell or a shell are slow on CI runners.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    globals: true,
    environment: 'node',
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../coverage/libs/term-config',
      provider: 'v8' as const,
    },
  },
}));
