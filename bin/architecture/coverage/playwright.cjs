const { createHash } = require('node:crypto');
const { readdirSync, readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { firstFailure } = require('../../../e2e/bin/first-failure.mjs');
const { counters } = require('./profiles.cjs');
const { partialSuite, browserRunners } = require('./report.cjs');

const id = 'e2e/playwright';

// The standalone test digest covers the applications, their tests and pinned
// dependencies. Only browser imports also depend on the harness and its fixtures.
function browserInputs(root, inputs) {
    const hash = createHash('sha256').update(inputs);
    // Include hidden fixture directories such as files-template/.kiao-config.
    const paths = ['e2e/playwright.config.ts', 'e2e/tsconfig.json', 'e2e/package.json', 'e2e/package-lock.json'];
    function visit(dir) {
        for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
            // Plugin fixtures can link to the live Vite cache. The locks above
            // and in the standalone digest identify installed dependencies.
            if (entry.name === 'node_modules' && !entry.isFile()) continue;
            const file = join(dir, entry.name);
            if (entry.isDirectory() || (entry.isSymbolicLink() && statSync(join(root, file)).isDirectory())) visit(file);
            else paths.push(file);
        }
    }
    for (const dir of ['e2e/tests', 'e2e/data', 'e2e/bin']) visit(dir);
    for (const path of paths.sort()) {
        const file = join(root, path);
        if (statSync(file).isFile()) hash.update(path + '\0').update(readFileSync(file)).update('\0');
    }
    return hash.digest('hex');
}

function scenarios(report) {
    const cases = new Map();
    function visit(suite, group) {
        for (const spec of suite.specs ?? []) {
            const name = [spec.file + ':' + spec.line, ...group, spec.title].join(' › ');
            if (spec.tests.length !== 1 || spec.tests[0].projectName !== 'chromium' || cases.has(spec.id))
                throw new Error('Expected unique Chromium scenarios in the base project');
            cases.set(spec.id, { name, test: spec.tests[0] });
        }
        for (const child of suite.suites ?? []) visit(child, [...group, child.title]);
    }
    for (const file of report.suites) visit(file, []);
    return cases;
}

function browserOutcome(test) {
    const last = test.results.at(-1);
    if (last?.status === 'interrupted') return 'interrupted';
    if (test.status === 'skipped') return 'skipped';
    if (last?.status !== 'passed' || !['expected', 'flaky'].includes(test.status)) return 'failed';
    return test.status === 'flaky' ? 'flaky' : 'passed';
}

function browserSuite(catalogue, report, inputs, failed) {
    const cases = scenarios(report);
    const suite = { id, browserInputs: inputs, date: report.stats.startTime, available: cases.size, passed: 0,
        skipped: 0, failures: [], omissions: [], interrupted: [], flaky: [], selected: [], notSelected: [], gaps: [] };
    for (const [key, item] of catalogue) if (!cases.has(key)) suite.notSelected.push(item.name);
    for (const [key, { name, test }] of cases) {
        if (catalogue.get(key)?.name !== name) throw new Error('Playwright scenario inventory changed during the run');
        suite.selected.push(name);
        const outcome = browserOutcome(test);
        if (['flaky', 'failed', 'interrupted'].includes(outcome))
            (suite.firstFailures ??= []).push({ scenario: name, ...firstFailure(test) });
        // Only the final attempt can attest to a nested test. Earlier attempts
        // can have published a different agent, even when the retry passed.
        for (const { type, description } of test.results.at(-1)?.annotations ?? []) {
            if (['go-pass', 'go-fail', 'go-skip'].includes(type))
                (suite.goTests ??= []).push({ scenario: name, name: description, action: type.slice(3) });
        }
        if (outcome === 'interrupted') suite.interrupted.push(name);
        else if (outcome === 'skipped') {
            const skip = test.annotations?.find(a => a.type === 'skip' || a.type === 'fixme');
            suite.omissions.push({ name, reason: skip?.description || 'Skipped by Playwright' });
            suite.skipped++;
        } else if (outcome === 'failed') suite.failures.push(name);
        else {
            if (outcome === 'flaky') suite.flaky.push(name);
            suite.passed++;
        }
    }
    suite.failed = !!(failed || report.errors?.length || !cases.size || suite.failures.length || suite.interrupted.length);
    return suite;
}

function readBrowser(data, inputs, scope) {
    const s = data?.suite;
    if (data?.version !== 1 || s?.id !== id || s.browserInputs !== inputs)
        throw new Error('Incompatible Playwright report or changed inputs. Run npm run coverage:e2e again.');
    const invalid = () => { throw new Error('Invalid Playwright coverage. Regenerate the report with npm run coverage:e2e.'); };
    const list = a => Array.isArray(a) && a.every(name => typeof name === 'string' && name.length);
    if (!Number.isFinite(Date.parse(s.date)) || typeof s.failed !== 'boolean' ||
        ![s.selected, s.notSelected, s.failures, s.interrupted, s.flaky, s.gaps].every(list) ||
        (s.prerequisites !== undefined && (!Array.isArray(s.prerequisites) ||
            s.prerequisites.some(item => !item || !list([item.name, item.image]) ||
                (item.missing !== undefined && !list([item.missing]))))) ||
        !Array.isArray(s.omissions) || s.omissions.some(o => !o || !list([o.name, o.reason])) ||
        !Number.isSafeInteger(s.passed) || s.passed < 0 || s.available !== s.selected.length ||
        s.skipped !== s.omissions.length || s.available !== s.passed + s.skipped + s.failures.length + s.interrupted.length ||
        (!s.failed && (!s.available || s.failures.length || s.interrupted.length)) || !Array.isArray(data.files)) invalid();
    if (s.captures !== undefined) {
        const { total, bytes, sourceBytes, empty, beforeClose } = s.captures ?? {};
        const count = n => Number.isSafeInteger(n) && n >= 0;
        const attempts = (rows, valid) => Array.isArray(rows) && rows.length <= total &&
            rows.every(row => row && s.selected.includes(row.scenario) && count(row.retry) && valid(row));
        if (![total, bytes, sourceBytes].every(count) || !attempts(empty, row => list([row.reason])) ||
            !attempts(beforeClose, row => count(row.scripts))) invalid();
    }
    const inventory = new Map(scope.map(f => [f.file, f]));
    const files = new Map();
    const positive = n => Number.isSafeInteger(n) && n > 0;
    const problems = [...s.flaky, ...s.failures, ...s.interrupted];
    const outcomes = [...problems, ...s.omissions.map(o => o.name)];
    if (s.firstFailures !== undefined && (!Array.isArray(s.firstFailures) ||
        s.firstFailures.some(row => !row || !problems.includes(row.scenario) || !list(row.attempts) ||
            typeof row.message !== 'string' || (row.location !== undefined && !list([row.location]))))) invalid();
    if (s.goTests !== undefined && (!Array.isArray(s.goTests) || s.goTests.some(item =>
        !item || !list([item.name]) || !s.selected.includes(item.scenario) ||
        !['pass', 'fail', 'skip'].includes(item.action)))) invalid();
    if (new Set([...s.selected, ...s.notSelected]).size !== s.selected.length + s.notSelected.length ||
        new Set(outcomes).size !== outcomes.length || !outcomes.every(name => s.selected.includes(name)))
        invalid();
    for (const row of data.files) {
        const entry = inventory.get(row?.file);
        if (!entry || files.has(row.file) || !row.detail ||
            !entry.suites.some(name => browserRunners.has(name))) invalid();
        const go = entry.language === 'go';
        for (const kind of go ? ['statements'] : ['statements', 'functions', 'branches']) {
            const points = row.detail[kind];
            if (!Array.isArray(points)) invalid();
            for (const p of points) {
                if (!p || !positive(p.line) || !positive(p.column) || !positive(p.end) || p.end < p.line ||
                    (p.endColumn !== undefined && !positive(p.endColumn)) || typeof p.hit !== 'boolean' ||
                    (go ? !positive(p.endColumn) || !Number.isSafeInteger(p.weight) || p.weight < 0 : p.weight !== undefined) ||
                    (kind === 'functions' ? typeof p.name !== 'string' : p.name !== undefined) ||
                    (kind === 'branches' ? !positive(p.arm) || typeof p.type !== 'string' || typeof p.branch !== 'string' ||
                        !/^[1-9]\d*:[1-9]\d*$/.test(p.branch) : p.type !== undefined || p.arm !== undefined || p.branch !== undefined)) invalid();
            }
        }
        files.set(row.file, row.detail);
    }
    return { suite: s, files };
}

function selectedBrowserSuite(browser, files) {
    if (!files.some(f => f.suites.some(name => browserRunners.has(name)))) return;
    const { suite } = browser;
    if (files.some(f => browser.files.has(f.file))) return suite;
    return { ...suite, gaps: [...suite.gaps, 'No Playwright profile for the selected sources'] };
}

// A start alone cannot distinguish nested callbacks or the two arms of an if.
// Relax only the JS end column for a one-to-one location. Repeated locations
// need a known end unique on both sides. Go keeps the full extent and weight.
function location(point, go) {
    return JSON.stringify([point.line, point.column, point.end, go && point.endColumn, point.weight,
        point.name?.replace(/^\(anonymous_\d+\)$/, '(anonymous)'), point.type, point.arm, point.branch]);
}

function pairCounters(original, extra, go, kind, unmatched) {
    const key = point => location(point, go);
    const base = Map.groupBy(original, key);
    const browser = Map.groupBy(extra, key);
    const pairs = new Map();
    function record(side, point, group, candidates) {
        const reason = !candidates.length ? 'no counterpart' : 'ambiguous location';
        unmatched.push({ kind, side, reason, line: point.line, column: point.column,
            end: point.end, endColumn: point.endColumn, name: point.name, type: point.type, branch: point.branch,
            arm: point.arm, weight: point.weight, occurrences: group.length, candidates: candidates.length });
    }
    for (const [id, group] of base) {
        const candidates = browser.get(id) ?? [];
        if (group.length === 1 && candidates.length === 1) {
            pairs.set(group[0], candidates[0]);
            continue;
        }
        for (const point of group) {
            const sameEnd = p => p.endColumn === point.endColumn;
            const matches = candidates.filter(sameEnd);
            if (point.endColumn !== undefined && matches.length === 1 && group.filter(sameEnd).length === 1)
                pairs.set(point, matches[0]);
            else record('standalone', point, group, candidates);
        }
    }
    const used = new Set(pairs.values());
    for (const [id, group] of browser) {
        for (const point of group) if (!used.has(point)) record('playwright', point, group, base.get(id) ?? []);
    }
    return pairs;
}

function withBrowser(file, browser) {
    const incoming = browser.files.get(file.file);
    if (!incoming || file.suites.includes(id)) return file;
    const suites = [...file.suites, id];
    if (!file.detail) return { ...file, suites, gap: 'No standalone profile for Playwright comparison' };
    const go = file.language === 'go';
    const detail = { ...file.detail };
    const unmatched = [];
    let matched = 0;
    for (const kind of go ? ['statements'] : ['statements', 'functions', 'branches']) {
        const pairs = pairCounters(file.detail[kind], incoming[kind], go, kind, unmatched);
        matched += pairs.size;
        detail[kind] = file.detail[kind].map(point => {
            const other = pairs.get(point);
            if (!other) return point;
            const hitBy = point.hitBy ?? (point.hit ? file.contributors : []);
            return { ...point, hit: point.hit || other.hit, hitBy: other.hit ? [...hitBy, id] : hitBy };
        });
    }
    const first = unmatched[0];
    const gap = [file.gap, first && unmatched.length + ' unmatched Playwright or standalone counters · ' +
        first.side + ' ' + first.kind + ' ' + first.line + ':' + first.column + ' · ' + first.reason].filter(Boolean).join(' · ');
    const failed = file.status === 'failed' || browser.suite.failed;
    return { ...file, suites, detail, counts: counters(file.language, detail),
        contributors: matched ? [...file.contributors, id] : file.contributors,
        status: failed ? 'failed' : gap || partialSuite(browser.suite) ? 'partial' : file.status,
        gap: gap || undefined, unmatched: first && unmatched };
}

module.exports = { browserInputs, scenarios, browserOutcome, browserSuite, readBrowser, selectedBrowserSuite, withBrowser };
