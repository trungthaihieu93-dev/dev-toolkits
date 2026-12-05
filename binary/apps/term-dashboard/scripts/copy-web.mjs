// Copies the built dashboard into td's package as web/. Nx asset copying skips
// gitignored dist paths, and `rm -rf`/`cp -R` do not exist on Windows.
// Run from the workspace root.
import { cp, rm } from 'node:fs/promises';

const from = 'dist/apps/term-dashboard-web';
const to = 'dist/apps/term-dashboard/web';

await rm(to, { recursive: true, force: true });
await cp(from, to, { recursive: true });
