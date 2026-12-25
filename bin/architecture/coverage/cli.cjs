const { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { parseArgs } = require('node:util');
const { spawnSync } = require('node:child_process');
const { begin, publish } = require('../publish.cjs');
const { inventory, measuredFiles, summarize, enrich } = require('./report.cjs');
const { selection, savedSelection, changedLines, changedFile, query, print } = require('./query.cjs');
const { root, runSuites, testEnv, goTargets, goFunctions } = require('./run.cjs');
const { browserInputs, readBrowser, selectedBrowserSuite, withBrowser } = require('./playwright.cjs');

const output = join(root, 'dist/architecture-with-tests');
const coverage = join(root, 'dist/coverage');
const saved = join(coverage, 'coverage.json');

function read(path) {
    return JSON.parse(readFileSync(path, 'utf8'));
}

function evaluate(work) {
    const dir = join(work, 'architecture');
    // Stage Conformance privately. Publish exactly one snapshot, including when
    // a forbidden edge or a failing test makes the combined command exit nonzero.
    const result = spawnSync('./bin/nx.sh', ['conformance:check'], {
        cwd: root, env: { ...testEnv(), KIAO_ARCH_OUTPUT: dir }, stdio: ['ignore', 2, 2],
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = 1;
    return read(join(dir, 'report.json'));
}

function run(options, work) {
    const { snapshot } = require('../collect.cjs');
    const model = snapshot({ tests: true });
    model.modules = goTargets(model.modules);
    const all = inventory(model);
    const browser = options.playwright && readBrowser(read(options.playwright), browserInputs(root, model.testInputs), all);
    let scope = selection(model, all, options);
    const diff = options.diff && changedLines(root, options.base || 'HEAD', scope);
    if (diff) scope = scope.filter(f => diff.changes.has(f.file));
    const scoped = options.component || options.file || options.diff;
    let files, suites, date, revision;
    if (options.read) {
        const data = read(saved);
        ({ files, suites } = savedSelection(data, scope, model.testInputs));
        date = data.date;
        revision = data.revision;
        if (options.metrics && revision.git !== model.revision.git)
            throw new Error('The saved coverage belongs to another revision. Rerun metrics without --read.');
    }
    if (options.metrics) begin(output);
    if (!options.read) {
        const results = runSuites(model, scope, work);
        files = measuredFiles(scope, results);
        goFunctions(model.modules, files, work);
        suites = [...results.values()].map(result => result.suite);
        date = new Date().toISOString();
        revision = model.revision;
    }
    const report = options.metrics && evaluate(work);
    if (!options.read || report) {
        const current = snapshot({ tests: true });
        if (current.testInputs !== model.testInputs || model.revision.git !== current.revision.git ||
            (browser && browser.suite.browserInputs !== browserInputs(root, current.testInputs)) ||
            (report && (report.revision.inputs !== model.revision.inputs || report.revision.git !== model.revision.git))) {
            throw new Error('Inputs changed during coverage. Run the measurement again.');
        }
    }
    const summarizeRun = () => summarize(model, files, suites, date, model.testInputs);
    const result = summary => ({ version: 1, revision, base: diff?.revision, ...summary, files });
    function save(path, data) {
        const temp = join(work, 'coverage.json');
        writeFileSync(temp, JSON.stringify(data) + '\n');
        renameSync(temp, path);
    }
    // A later --read must never pick up optional counters without --playwright.
    if (!scoped && !options.read && browser) save(saved, result(summarizeRun()));
    const imported = browser && selectedBrowserSuite(browser, files);
    if (imported) {
        files = files.map(f => withBrowser(f, browser));
        goFunctions(model.modules, files.filter(f => browser.files.has(f.file)), work);
        suites = [...suites, imported];
    }
    if (diff) files = files.map(f => changedFile(f, diff.changes.get(f.file)));
    const summary = summarizeRun();
    const data = result(summary);
    if (!options.read || report) {
        save(scoped ? join(coverage, 'selection.json') : browser ? join(coverage, 'with-playwright.json') : saved, data);
    }
    if (report) {
        enrich(report, summary);
        publish(output, report);
        console.error('Published dist/architecture-with-tests/report.json and plan.md');
    }
    if (data.status === 'failed') process.exitCode = 1;
    print(query(data, options), options);
}

function main() {
    const { values } = parseArgs({ options: {
        component: { type: 'string' }, file: { type: 'string' }, diff: { type: 'boolean' }, base: { type: 'string' },
        uncovered: { type: 'boolean' }, read: { type: 'boolean' }, json: { type: 'boolean' },
        playwright: { type: 'string' },
        metrics: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help) {
        console.log('npm run coverage -- [--component ID] [--file PATH] [--diff [--base REV]] [--uncovered] [--read] [--playwright PATH] [--json]\n' +
            'Run the relevant suites, including library consumers, or use --read for the last full measurement. --diff defaults to HEAD.\n' +
            'npm run coverage:e2e creates dist/coverage/playwright.json on a separate throwaway stack. Import it with --playwright PATH.\n' +
            'npm run metrics combines all suites and Conformance with separate history.');
        return;
    }
    if (values.metrics && ((values.read && !values.playwright) || values.component || values.file || values.diff)) {
        throw new Error('Use npm run coverage for a scoped or saved measurement.');
    }
    if (values.base && !values.diff) throw new Error('Use --base with --diff.');
    if (values.playwright === '') throw new Error('Use --playwright with a report path.');
    mkdirSync(coverage, { recursive: true });
    const work = mkdtempSync(join(coverage, '.run-'));
    try { run(values, work); }
    finally { rmSync(work, { recursive: true, force: true }); }
}

try { main(); }
catch (error) {
    console.error('Coverage: ' + (error.path === saved && error.code === 'ENOENT'
        ? 'No full measurement. Run npm run coverage first.' : error.message));
    process.exitCode = 1;
}
