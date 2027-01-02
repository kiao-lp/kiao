const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { goProfile, goText, vitestProfile } = require('./profiles.cjs');
const { goOutcomes, vitestOutcomes } = require('./outcomes.cjs');
const { vitestConfig, piSuite } = require('./references.cjs');
const { withPostgres, database } = require('./postgres.cjs');
const { workerPrerequisites, publicationPrerequisites } = require('./prerequisites.cjs');

const root = resolve(__dirname, '../../..');
const json = path => JSON.parse(readFileSync(path, 'utf8'));

// A runner's own credentials, browser session and worker paths must not configure its tests.
function testEnv() {
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
        if (/^(KIAO_|CODEX_|CLAUDE_|VITE_)/.test(key) && !key.includes('_TEST_')) delete env[key];
    }
    delete env.GOROOT;
    delete env[database];
    // The publication replay test belongs to the throwaway KIAO stack.
    delete env.KIAO_APM_TEST_RESOURCE_URL;
    delete env.KIAO_APM_TEST_AGENT_ID;
    return { ...env, GOWORK: 'off', GOTOOLCHAIN: 'local', VITE_PLUGIN_PATHS: '', CI: 'true' };
}

function execute(cwd, command, args, allowFailure = false, env = testEnv()) {
    const run = spawnSync(command, args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (run.error) throw run.error;
    if (run.status !== 0 && !allowFailure) {
        throw new Error(command + ' failed\n' + (run.stderr || run.stdout).slice(-1800));
    }
    if (run.status !== 0 && run.stderr) console.error(run.stderr.slice(-1500));
    return run;
}

// A test can import a library even if its production package never does.
// Require a local replacement pointing at the inventoried copy of that module.
function goTargets(modules) {
    const go = execute(root, './bin/find-go.sh', []).stdout.trim();
    return modules.map(mod => {
        const cwd = join(root, mod.root);
        const manifest = JSON.parse(execute(cwd, go, ['mod', 'edit', '-json']).stdout);
        const dependencies = modules.filter(other => manifest.Replace?.some(({ Old, New }) =>
            Old.Path === other.name && !New.Version && resolve(cwd, New.Path) === join(root, other.root) &&
            manifest.Require?.some(req => req.Path === Old.Path && (!Old.Version || req.Version === Old.Version))));
        return { ...mod, dependencies: dependencies.map(d => d.root) };
    });
}

function goSuite(mod, modules, work) {
    const go = execute(root, './bin/find-go.sh', []).stdout.trim();
    const cwd = join(root, mod.root);
    const path = join(work, mod.root.replaceAll('/', '-') + '.cover');
    const providers = modules.filter(other => mod.dependencies.includes(other.root));
    const targets = ['./...', ...providers.map(other => other.name + '/...')];
    const suite = { id: mod.root };
    function test(env, prerequisite) {
        if (prerequisite) suite.prerequisites = [prerequisite];
        if (mod.root === 'operation/worker') suite.prerequisites = workerPrerequisites(cwd, work, env, go);
        if (mod.root === 'operation/agentic-resource-manager') suite.prerequisites = publicationPrerequisites(root, env);
        return execute(cwd, go, ['test', '-json', '-count=1', '-covermode=set', '-coverpkg=' + targets.join(','),
            '-coverprofile=' + path, './...'], true, env);
    }
    const run = mod.root === 'operation/hybridflow-store' ? withPostgres(work, testEnv(), test) : test(testEnv());
    Object.assign(suite, goOutcomes(run.stdout, (name, site) => console.error(name, site ?? '')));
    suite.failed = run.status !== 0 || !!suite.failedPackages?.length || !!suite.failures.length || !!suite.interrupted.length;
    for (const name of suite.failedPackages ?? []) console.error('Failed package · ' + name);
    const files = existsSync(path) ? goProfile([mod, ...providers], readFileSync(path, 'utf8')) : new Map();
    if (!files.size) suite.failed = true;
    return { suite, files };
}

function goFunctions(modules, files, work) {
    // Compute each function percentage from the union. Per-suite percentages
    // cannot tell which statements were hit by both suites.
    for (const mod of modules) {
        const selected = files.filter(f => f.suite === mod.root && f.detail);
        if (!selected.length) continue;
        const go = execute(root, './bin/find-go.sh', []).stdout.trim();
        const path = join(work, 'union.cover');
        writeFileSync(path, goText(mod, selected));
        const output = execute(join(root, mod.root), go, ['tool', 'cover', '-func=' + path]).stdout;
        const functions = goProfile(mod, 'mode: set\n', output);
        for (const f of selected) f.detail.functions = functions.get(f.file)?.functions ?? [];
    }
}

function vitestSuite(id, work, model) {
    const mcp = id === 'reference/kiao-mcp';
    const cwd = mcp ? join(work, 'agentic-resources/mcp-kiao') : join(root, 'exchange/dashboard');
    const npmFlags = ['--include=dev', '--prefer-offline', '--no-fund', '--no-audit', '--no-save'];
    if (mcp) {
        execute(root, 'python3', ['-B', join(__dirname, 'stage-mcp.py'), cwd, model.revision.pins[id]]);
        const version = json(join(cwd, 'package-lock.json')).packages['node_modules/vitest'].version;
        // This independent package has its own Vitest major. Only install its matching
        // provider in the disposable export, never in the checked-out agent resource.
        execute(cwd, 'npm', ['install', ...npmFlags, '@vitest/coverage-v8@' + version, 'vitest@' + version]);
    } else {
        const versions = json(join(cwd, 'package.json')).devDependencies;
        const ready = ['vitest', '@vitest/coverage-v8'].every(name => {
            const path = join(cwd, 'node_modules', name, 'package.json');
            return existsSync(path) && json(path).version === versions[name];
        });
        if (!ready) {
            execute(cwd, 'npm', ['ci', ...npmFlags]);
        }
    }
    const version = json(join(cwd, 'node_modules/vitest/package.json')).version;
    const dir = join(work, mcp ? 'mcp' : id === piSuite ? 'pi' : 'dashboard');
    const output = dir + '.json';
    const run = execute(cwd, process.execPath, [
        'node_modules/vitest/vitest.mjs', 'run', '--coverage.enabled', '--coverage.provider=v8',
        ...vitestConfig(root, cwd, id, dir),
        '--coverage.exclude=**/*.{test,spec}.*',
        '--coverage.exclude=src/setupTests.ts', '--coverage.exclude=**/*.d.ts', '--coverage.reportOnFailure',
        '--coverage.reporter=json', '--coverage.reportsDirectory=' + dir, '--reporter=json', '--outputFile=' + output,
        '--maxWorkers=4',
    ], true);
    const results = json(output);
    const suite = { id, version, node: process.version, failed: run.status !== 0 || !results.success,
        ...vitestOutcomes(results, mcp ? cwd : root, mcp ? id : '') };
    if (suite.failures.length || suite.interrupted.length || suite.failedFiles?.length) suite.failed = true;
    for (const failure of results.testResults.filter(test => test.status === 'failed')) {
        const failed = failure.assertionResults?.filter(test => test.status === 'failed');
        if (!failed?.length) continue;
        const messages = failed.flatMap(test => test.failureMessages ?? []);
        console.error(failure.name, (messages.join('\n') || 'Failed').slice(0, 1200));
    }
    const path = join(dir, 'coverage-final.json');
    if (!existsSync(path)) return { suite: { ...suite, failed: true }, files: new Map() };
    return { suite, files: vitestProfile(cwd, id, json(path), root) };
}

function runSuites(model, files, work) {
    const results = new Map();
    const ids = new Set(files.flatMap(f => f.suites));
    let referenceReady = false;
    for (const id of ids) {
        console.error('Measuring ' + id + '…');
        try {
            const mod = model.modules.find(m => m.root === id);
            if (!mod && id !== piSuite && !referenceReady) {
                execute(root, './bin/nx.sh', ['run', 'kiao-worker:build', '--outputStyle=static']);
                referenceReady = true;
            }
            results.set(id, mod ? goSuite(mod, model.modules, work) : vitestSuite(id, work, model));
        } catch (error) {
            console.error(id + ': ' + error.message);
            results.set(id, { suite: { id, failed: true, skipped: 0 }, files: new Map() });
        }
    }
    return results;
}

module.exports = { goTargets, goFunctions, runSuites, root, testEnv };
