import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../', import.meta.url));

function checkout(t, files) {
    const root = mkdtempSync(join(tmpdir(), 'kiao build '));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const file of files) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        copyFileSync(join(source, file), join(root, file));
    }
    return root;
}

test('a failed shared build cannot authorize delivery with an earlier stamp', t => {
    const root = checkout(t, ['bin/build-all.sh', 'bin/require-build-all.sh']);
    const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Test',
        '-c', 'user.email=test@localhost', ...args]);
    git('init', '-q');
    git('commit', '-qm', 'fixture', '--allow-empty');
    const catalogue = join(root, 'agentic-resources.json');
    const stamp = join(root, 'dist/kiao-build-revision');
    writeFileSync(catalogue, '{}');
    writeFileSync(join(root, 'bin/nx.sh'), `#!/bin/sh
if [ "$1" = conformance:check ]; then exit "\${FAIL_CHECK:-0}"; fi
exit "\${FAIL_BUILD:-0}"
`, { mode: 0o755 });
    const run = (script, env = {}) => spawnSync(join(root, 'bin', script), [], {
        env: { ...process.env, ...env }, encoding: 'utf8',
    });
    const build = () => {
        const result = run('build-all.sh');
        assert.equal(result.status, 0, result.stderr);
        assert.equal(readFileSync(stamp, 'utf8'), git('rev-parse', 'HEAD').toString());
        assert.equal(run('require-build-all.sh').status, 0);
    };

    build();
    assert.equal(run('build-all.sh', { FAIL_CHECK: '17' }).status, 17);
    assert.equal(existsSync(stamp), false);
    build();
    assert.equal(run('build-all.sh', { FAIL_BUILD: '19' }).status, 19);
    assert.equal(existsSync(stamp), false);
    assert.notEqual(run('require-build-all.sh').status, 0);
    build();
    writeFileSync(catalogue, '{"resources":[]}');
    assert.notEqual(run('require-build-all.sh').status, 0);
    build();
    git('commit', '-qm', 'next', '--allow-empty');
    assert.notEqual(run('require-build-all.sh').status, 0);
});

function nxCheckout(t) {
    const root = checkout(t, [
        '.gitignore', 'nx.json', 'package.json', 'package-lock.json', 'bin/nx.sh', 'bin/architecture/nx-plugin.cjs',
        'reference/kiao-style/project.json', 'reference/kiao-style/.gitignore',
        'reference/kiao-worker/project.json', 'exchange/dashboard/project.json',
    ]);
    mkdirSync(join(root, 'node_modules'));
    for (const name of ['.bin', 'nx', '@nx', 'ajv', 'typescript']) {
        symlinkSync(join(source, 'node_modules', name), join(root, 'node_modules', name), 'dir');
    }
    return root;
}

test('Nx restores deleted reference outputs and rebuilds after a source change', t => {
    const root = nxCheckout(t);
    const project = join(root, 'reference/kiao-style');
    const input = join(project, 'input');
    const output = join(project, 'dist/result');
    const calls = join(root, 'calls');
    writeFileSync(join(project, 'package.json'), JSON.stringify({
        name: 'kiao-style', private: true, scripts: { build: 'node build.cjs' },
    }));
    writeFileSync(join(project, 'build.cjs'), `
const fs = require('node:fs');
fs.appendFileSync('../../calls', 'x');
fs.mkdirSync('dist', { recursive: true });
fs.copyFileSync('input', 'dist/result');
`);
    const build = () => {
        execFileSync(join(root, 'bin/nx.sh'), ['run', 'kiao-style:build', '--excludeTaskDependencies'], {
            timeout: 30_000,
        });
        return [readFileSync(output, 'utf8'), readFileSync(calls, 'utf8')];
    };
    writeFileSync(input, 'first');
    assert.deepEqual(build(), ['first', 'x']);
    rmSync(join(project, 'dist'), { recursive: true });
    assert.deepEqual(build(), ['first', 'x']);
    writeFileSync(input, 'second');
    assert.deepEqual(build(), ['second', 'xx']);
});

test('Dashboard variants run in the selected checkout and read external inputs on every build', t => {
    const root = nxCheckout(t);
    const project = join(root, 'exchange/dashboard');
    const plugin = mkdtempSync(join(tmpdir(), 'external plugin '));
    t.after(() => rmSync(plugin, { recursive: true, force: true }));
    const input = join(plugin, 'input');
    writeFileSync(join(project, 'package.json'), JSON.stringify({
        name: 'dashboard', private: true, scripts: { build: 'node build.cjs' },
    }));
    writeFileSync(join(project, 'build.cjs'), `
const fs = require('node:fs');
const { VITE_PLUGIN_PATHS, VITE_NO_SECURITY, VITE_NO_SERVICE_WORKER, VITE_PLANTUML_SERVER_URL } = process.env;
fs.mkdirSync('build', { recursive: true });
fs.writeFileSync('build/result', JSON.stringify([
  VITE_PLUGIN_PATHS ? fs.readFileSync(VITE_PLUGIN_PATHS + '/input', 'utf8') : null,
  VITE_NO_SECURITY, VITE_NO_SERVICE_WORKER, VITE_PLANTUML_SERVER_URL
]));
`);
    const build = variant => {
        execFileSync(join(root, 'bin/nx.sh'), ['run', 'dashboard:build:' + variant, '--excludeTaskDependencies'], {
            cwd: plugin,
            env: { ...process.env, VITE_PLUGIN_PATHS: plugin, VITE_NO_SERVICE_WORKER: 'true' },
            timeout: 30_000,
        });
        return JSON.parse(readFileSync(join(project, 'build/result'), 'utf8'));
    };
    writeFileSync(input, 'first');
    const base = [null, 'true', 'false', '/plantuml'];
    assert.deepEqual(build('image'), base);
    assert.deepEqual(build('executable'), ['first', 'true', 'true', '/plantuml']);
    writeFileSync(input, 'second');
    assert.deepEqual(build('executable'), ['second', 'true', 'true', '/plantuml']);
    assert.deepEqual(build('image'), base);
});
