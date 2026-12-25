// The only coverage entry point that starts KIAO. Use the repository runner so
// stack lifetime, fixture isolation and Playwright readiness stay in one place.
const { execFileSync, spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { snapshot } = require('../collect.cjs');
const { root, testEnv, goTargets } = require('./run.cjs');
const { inventory, captureSummary } = require('./report.cjs');
const { browserConfig } = require('./references.cjs');
const { goProfile } = require('./profiles.cjs');
const { withPostgres, database } = require('./postgres.cjs');
const { browserProfile } = require('./browser-profile.cjs');
const { browserInputs, scenarios, browserSuite, readBrowser } = require('./playwright.cjs');

const dir = join(root, 'dist/coverage');
const results = join(root, 'log/e2e-results.json');

function browserEnv(work) {
    const env = testEnv();
    // Do not silently connect an inherited store, reuse a live stack, or serve
    // a prebuilt assembly whose sources differ from this measurement.
    for (const key of Object.keys(env)) if (key.startsWith('E2E_')) delete env[key];
    for (const key of ['E2E_VIBE', 'E2E_CLAUDE_PERMISSIONS']) if (process.env[key] === '1') env[key] = '1';
    for (const key of ['E2E_BUDGET_SECONDS', 'E2E_GLOBAL_TIMEOUT_MS']) {
        const value = process.env[key];
        if (!value) continue;
        if (!/^[1-9]\d{0,7}$/.test(value)) throw new Error('Invalid duration for ' + key);
        env[key] = value;
    }
    const shards = process.env.E2E_SHARDS || '1';
    if (!/^[1-6]$/.test(shards)) throw new Error('Use E2E_SHARDS between 1 and 6');
    return { ...env, E2E_SHARDS: shards, E2E_COVERAGE_DIR: work, E2E_APM_PUBLICATION: '1' };
}

function prepare(work, modules, env, go, boards) {
    const run = (cwd, command, args) => execFileSync(command, args, { cwd, env, stdio: 'inherit' });
    run(root, './bin/nx.sh', ['run', 'kiao-mcp:build', '--outputStyle=static']);
    for (const [folder, dependency] of [['exchange/dashboard', 'ast-v8-to-istanbul'], ['e2e', '@playwright/test']]) {
        const cwd = join(root, folder);
        if (!existsSync(join(cwd, 'node_modules', dependency, 'package.json')))
            run(cwd, 'npm', ['ci', '--include=dev', '--prefer-offline', '--no-fund', '--no-audit']);
    }
    browserConfig(root, work);
    mkdirSync(join(work, 'go'));
    const names = ['worker', 'agentic-resource-manager'];
    if (boards) names.push('hybridflow-store');
    for (const name of names) {
        const mod = modules.find(m => m.root === 'operation/' + name);
        const providers = modules.filter(m => mod.dependencies.includes(m.root));
        const packages = ['./...', ...providers.map(m => m.name + '/...')].join(',');
        if (name === 'worker') env.E2E_WORKER_COVERAGE_PACKAGES = packages;
        run(join(root, mod.root), go, ['build', '-cover', '-covermode=set', '-coverpkg=' + packages,
            '-o', join(work, name), '.']);
    }
}

function run(env, args) {
    // The runner's normal summary counts every listed test as skipped.
    const child = spawnSync('bin/run-tests.sh', args, { cwd: join(root, 'e2e'), env,
        stdio: args.includes('--list') ? ['ignore', 'ignore', 'inherit'] : 'inherit' });
    if (child.error) throw child.error;
    if (!existsSync(results)) throw new Error('Playwright returned no results. Check log/e2e-run.log.');
    return { failed: child.status !== 0, report: JSON.parse(readFileSync(results, 'utf8')) };
}

function runWithBoards(work, env, args) {
    return withPostgres(work, env, (fixture, prerequisite) => {
        console.log('Board store · ' + prerequisite.image + ' · ' + (prerequisite.missing || 'ready'));
        if (fixture[database]) {
            // Only the dedicated store process reads the database URL. The
            // browser and worker receive a fresh service credential instead.
            writeFileSync(join(work, 'store.url'), fixture[database], { mode: 0o600 });
            env.E2E_HYBRIDFLOW_URL = 'http://127.0.0.1:48380';
            env.E2E_HYBRIDFLOW_TOKEN = randomBytes(32).toString('hex');
        }
        return { ...run(env, args), prerequisite };
    });
}

function services(work, modules, suite, go, env) {
    const dir = join(work, 'go');
    const count = globSync('covcounters.*', { cwd: dir }).length;
    const expected = (Number(env.E2E_SHARDS) + 1) * 2 + (env.E2E_HYBRIDFLOW_URL ? 1 : 0);
    if (count < expected) suite.gaps.push('Missing Go counters from one or more temporary services');
    const output = join(work, 'services.cover');
    let profile = 'mode: set\n';
    if (count) {
        execFileSync(go, ['tool', 'covdata', 'textfmt', '-i=' + dir, '-o=' + output], { cwd: root, env });
        profile = readFileSync(output, 'utf8');
    }
    const publication = join(work, 'publication.cover');
    const blocks = existsSync(publication) ? readFileSync(publication, 'utf8').replace(/^mode: set\n/, '') : '';
    if (!blocks.trim() && suite.goTests?.some(test => test.action === 'pass'))
        suite.gaps.push('Missing Go counters from the publication test');
    profile += blocks;
    return goProfile(modules, profile);
}

async function collect(work, args, boards) {
    const env = browserEnv(work);
    if (boards && env.E2E_SHARDS !== '1') throw new Error('The temporary board store requires E2E_SHARDS=1.');
    const model = snapshot({ tests: true });
    const inputs = browserInputs(root, model.testInputs);
    const go = execFileSync('./bin/find-go.sh', { cwd: root, env, encoding: 'utf8' }).trim();
    model.modules = goTargets(model.modules);
    const scope = inventory(model);
    prepare(work, model.modules, env, go, boards);
    const list = run(env, ['--list']);
    if (list.failed || list.report.errors?.length) throw new Error('Could not list Playwright scenarios. Check log/e2e-run.log.');
    const catalogue = scenarios(list.report);
    console.log('Playwright inventory · ' + catalogue.size + ' scenarios available');
    const { report, failed, prerequisite } = boards ? runWithBoards(work, env, args) : run(env, args);
    const suite = browserSuite(catalogue, report, inputs, failed);
    if (prerequisite) suite.prerequisites = [prerequisite];
    const scripts = await browserProfile(root, work, scope, suite, scenarios(report));
    const backend = services(work, model.modules, suite, go, env);
    const files = [...scripts, ...backend].map(([file, detail]) => ({ file, detail }));
    const current = snapshot({ tests: true });
    if (browserInputs(root, current.testInputs) !== inputs || model.revision.git !== current.revision.git)
        throw new Error('Inputs changed during Playwright coverage. Rerun the measurement.');
    const data = { version: 1, revision: model.revision, suite, files };
    readBrowser(data, inputs, scope);
    const name = 'playwright.json';
    writeFileSync(join(work, name), JSON.stringify(data) + '\n');
    renameSync(join(work, name), join(dir, name));
    console.log('Published dist/coverage/' + name + ' · ' + suite.passed + '/' + suite.available +
        ' selected scenarios passed · ' + suite.skipped + ' skipped · ' + suite.notSelected.length +
        ' outside selection · ' + files.length + ' profiles');
    console.log(captureSummary(suite.captures));
    for (const gap of suite.gaps) console.log('Instrumentation · ' + gap);
    if (suite.failed) process.exitCode = 1;
}

async function main(args) {
    if (args.includes('--help')) {
        console.log('npm run coverage:e2e -- [--hybridflow] [tests/dashboard/NAME.spec.ts ...] [--grep PATTERN]');
        return;
    }
    // Keep the project, reporters and lifecycle owned by the throwaway runner.
    let boards = false;
    for (let i = 0; i < args.length; i++) {
        if (['--grep', '-g', '--grep-invert'].includes(args[i]) && i + 1 < args.length) i++;
        else if (args[i] === '--hybridflow') {
            boards = true;
            args.splice(i--, 1);
        }
        else if (args[i].startsWith('-')) throw new Error('Use spec paths and --grep or --grep-invert for browser coverage.');
    }
    mkdirSync(dir, { recursive: true });
    const work = mkdtempSync(join(dir, '.browser-'));
    try { await collect(work, args, boards); }
    finally { rmSync(work, { recursive: true, force: true }); }
}

main(process.argv.slice(2)).catch(error => {
    console.error('Playwright coverage: ' + error.message);
    process.exitCode = 1;
});
