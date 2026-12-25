const { spawnSync } = require('node:child_process');
const { existsSync, globSync, mkdirSync, readFileSync, symlinkSync } = require('node:fs');
const { isAbsolute, join } = require('node:path');
const { docker, localDocker } = require('./postgres.cjs');

function publicationPrerequisites(root, env) {
    // The test publishes to its own local bare repository.
    delete env.KIAO_APM_TEST_PROJECT;
    delete env.KIAO_APM_TEST_CLI;
    const apm = spawnSync('python3', ['-B', 'bin/apm-runtime.py'], { cwd: root, env, encoding: 'utf8' });
    if (apm.status !== 0 || !apm.stdout.trim()) return [{ name: 'APM', missing: 'check bin/apm-runtime.py and Python venv' }];
    env.KIAO_APM_TEST_CLI = apm.stdout.trim();
    return [{ name: 'APM', version: JSON.parse(readFileSync(join(root, 'agentic-resources.json'), 'utf8')).apmVersion }];
}

function fixtureImages(cwd) {
    const tests = globSync('internal/hybridflow-runner/http/container*_test.go', { cwd });
    const files = [...tests, 'internal/toolbox/docker/probe.go'];
    return [...new Set(files.flatMap(file =>
        readFileSync(join(cwd, file), 'utf8').match(/[\w./-]+@sha256:[a-f0-9]{64}/g) ?? []))].sort();
}

function workerPrerequisites(cwd, work, env, go) {
    const items = [];
    function prepare(name, action) {
        const item = { name };
        items.push(item);
        try { action(item); }
        catch (error) { item.missing = error.message; }
    }
    prepare('Docker fixtures', item => {
        if (env.KIAO_TEST_CONTAINER_EXEC !== undefined) {
            if (env.KIAO_TEST_CONTAINER_EXEC !== '1') item.missing = 'KIAO_TEST_CONTAINER_EXEC disabled';
            return;
        }
        if (process.platform !== 'linux') throw new Error('requires Linux');
        localDocker(env);
        const images = fixtureImages(cwd);
        if (!images.length) throw new Error('no pinned images found');
        item.images = images;
        const missing = images.filter(image => {
            try { return docker(['image', 'inspect', '--format', '{{.Os}}', image], env) !== 'linux'; }
            catch { return true; }
        });
        if (missing.length) throw new Error('load the pinned Linux images ' + missing.join(', '));
        env.KIAO_TEST_CONTAINER_EXEC = '1';
    });
    prepare('Vibe', item => {
        if (env.KIAO_TEST_VIBE !== undefined) {
            if (env.KIAO_TEST_VIBE !== '1') item.missing = 'KIAO_TEST_VIBE disabled';
            return;
        }
        const probe = spawnSync('sh', ['-c', 'command -v vibe-acp && command -v vibe-app-server'], { env });
        if (probe.status !== 0) throw new Error('requires vibe-acp and vibe-app-server on PATH');
        env.KIAO_TEST_VIBE = '1';
    });
    prepare('Pi', item => {
        if (env.KIAO_PI_TEST_CLI) return;
        // Reuse the worker's integrity checks, lockfile and launcher in a private prefix.
        const prefix = join(work, 'toolbox');
        mkdirSync(join(prefix, 'bin'), { recursive: true });
        symlinkSync(process.execPath, join(prefix, 'bin/node'));
        // The toolbox normally puts its npm cache under the prefix. Reuse
        // npm's integrity-checked tarballs across runs, keeping the CLI, logs
        // and installation ledger private to this measurement.
        const cache = spawnSync('npm', ['config', 'get', 'cache'], { cwd, env, encoding: 'utf8' });
        const shared = cache.status === 0 && cache.stdout.trim();
        if (shared && isAbsolute(shared) && existsSync(join(shared, '_cacache'))) {
            mkdirSync(join(prefix, 'npm/cache'), { recursive: true });
            symlinkSync(join(shared, '_cacache'), join(prefix, 'npm/cache/_cacache'), 'dir');
        }
        const result = spawnSync(go, ['run', '.', 'toolbox', 'preinstall', '--prefix', prefix, 'pi-cli'], {
            cwd, env: { ...env, npm_config_prefer_offline: 'true', npm_config_fetch_retries: '2' }, encoding: 'utf8',
        });
        const versions = globSync('pi/*/bin/pi', { cwd: prefix });
        if (result.status !== 0 || versions.length !== 1) {
            const code = result.error?.code || result.signal ||
                /npm (?:error|ERR!) code ([A-Z0-9_]+)/.exec(result.stdout + result.stderr)?.[1];
            throw new Error('Pi preinstall failed' + (code ? ' (' + code + ')' : '') + '. Check npm access or set KIAO_PI_TEST_CLI');
        }
        item.version = versions[0].split('/')[1];
        env.KIAO_PI_TEST_CLI = join(prefix, versions[0]);
    });
    return items;
}

module.exports = { workerPrerequisites, publicationPrerequisites, fixtureImages };
