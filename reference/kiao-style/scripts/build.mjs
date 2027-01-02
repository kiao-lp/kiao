import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

if (process.argv.includes('--clean')) {
    await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
}
await import('./build-css.mjs');
execFileSync(process.execPath, [fileURLToPath(import.meta.resolve('typescript/bin/tsc'))], {
    cwd: new URL('../', import.meta.url),
    stdio: 'inherit',
});
