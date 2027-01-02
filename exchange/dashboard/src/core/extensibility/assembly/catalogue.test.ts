import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { readCatalogue } from '../../../../vite-plugins/assembly-shared.mjs';

function externalProject(id: unknown) {
    const dir = mkdtempSync(join(tmpdir(), 'dashboard-plugin-'));
    onTestFinished(() => {
        vi.unstubAllEnvs();
        rmSync(dir, { recursive: true, force: true });
    });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ kiaoPlugin: { id } }));
    vi.stubEnv('VITE_PLUGIN_PATHS', dir);
    return dir;
}

it.each(['.', '..', 'a/../b', 'a\\b', '/absolute', 'C:relative', '%2e%2e', '.\t.', '.. ', 'a?b', 'a#b', 42])(
    'rejects plugin ID %j before preparing the project or its output directory', id => {
        const dir = externalProject(id);
        expect(() => readCatalogue()).toThrow(/invalid plugin id/i);
        expect(existsSync(join(dir, 'node_modules'))).toBe(false);
    },
);

it('keeps a single folder name distinct from the external project path', () => {
    const dir = externalProject('example-v2.1');
    expect(readCatalogue()).toContainEqual({ id: 'example-v2.1', dir });
});
