const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { browserInputs, browserSuite, browserOutcome, scenarios, readBrowser, selectedBrowserSuite, withBrowser } = require('./playwright.cjs');
const { counters } = require('./profiles.cjs');
const { partialSuite, summarize } = require('./report.cjs');
const { changedFile } = require('./query.cjs');
const { publish } = require('../publish.cjs');

function fixture(...cases) {
    return { stats: { startTime: '2026-12-20T11:00:00Z' }, suites: [{ suites: [{ title: 'Reader',
        specs: cases.map(([title, status = 'expected', result = 'passed']) => ({
            file: 'book.spec.ts', line: 3, id: title, title,
            tests: [{ projectName: 'chromium', status, results: [{ status: result }],
                annotations: status === 'skipped' ? [{ type: 'skip', description: 'Needs a temporary store' }] : [] }],
        })),
    }] }] };
}

const selected = fixture(['opens']);
const suite = browserSuite(scenarios(fixture(['opens'], ['saves'])), selected, 'digest', false);
const source = { file: 'exchange/dashboard/src/book.ts', language: 'script', status: 'complete',
    suites: ['exchange/dashboard'], contributors: ['exchange/dashboard'] };
const loc = { line: 5, column: 2, end: 5, endColumn: 12, hit: false };
const detail = { statements: [loc], functions: [], branches: [
    { ...loc, type: 'if', branch: '5:2', arm: 1 }, { ...loc, type: 'if', branch: '5:2', arm: 2 },
] };
const data = { version: 1, suite, files: [{ file: source.file, detail }] };

test('distinguishes filtered scenarios, skipped tests, interrupted attempts and retries', () => {
    const cases = [['opens'], ['saves', 'flaky'], ['edits', 'skipped', 'skipped'], ['imports', 'unexpected', 'failed'],
        ['exports', 'unexpected', 'interrupted']];
    const result = browserSuite(scenarios(fixture(...cases, ['copies'])), fixture(...cases), 'inputs', false);
    assert.equal(result.passed, 2);
    assert.equal(result.available, 5);
    assert.equal(result.skipped, 1);
    assert.equal(result.omissions[0].reason, 'Needs a temporary store');
    assert.match(result.notSelected[0], /copies/);
    assert.match(result.flaky[0], /saves/);
    assert.match(result.failures[0], /imports/);
    assert.match(result.interrupted[0], /exports/);
    assert.equal(result.failed, true);
    assert.equal(partialSuite(suite), true);
    assert.equal(summarize({ elements: [] }, [], [suite]).status, 'partial');
    assert.equal(summarize({ elements: [] }, [], [result]).status, 'failed');
    assert.throws(() => browserSuite(new Map(), selected, 'inputs', false), /inventory changed/);
});

test('publishes the first Playwright error and every attempt even when the last retry passes', t => {
    const dir = mkdtempSync(join(tmpdir(), 'playwright-plan-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const report = fixture(['opens'], ['moves', 'flaky'], ['copies', 'unexpected', 'failed']);
    const [, moves, copies] = report.suites[0].suites[0].specs;
    moves.tests[0].results.unshift(
        { status: 'timedOut', errors: [
            { message: '\x1b[31mTimeoutError: locator.hover\x1b[0m' },
            { message: 'canvas intercepts pointer events\n```', location: { file: '/work/book.spec.ts', line: 44, column: 60 } },
        ] },
        { status: 'failed', error: { message: 'unrelated retry error' } },
    );
    copies.tests[0].results[0].error = { message: 'Copy failed' };
    const suite = browserSuite(scenarios(report), report, 'digest', true);
    const imported = readBrowser({ version: 1, suite, files: [] }, 'digest', []);
    const model = { elements: [], revision: { git: 'example', pins: {} }, status: 'ok',
        coverage: { goTarget: {}, excluded: [], gaps: [], partial: [] }, assemblies: [], assembly: [],
        violations: [], runtime: [], rules: [], relations: [], build: [], prerequisites: [] };
    publish(dir, { ...model, testCoverage: summarize(model, [], [imported.suite]) });
    const [saved] = JSON.parse(readFileSync(join(dir, 'report.json'))).testCoverage.suites;
    assert.deepEqual(saved.firstFailures.map(row => row.scenario), [...saved.flaky, ...saved.failures]);
    assert.deepEqual(saved.firstFailures[0].attempts, ['timedOut', 'failed', 'passed']);
    const plan = readFileSync(join(dir, 'plan.md'), 'utf8');
    assert.ok(plan.includes([
        '    book.spec.ts:3 › Reader › moves  [timedOut → failed → passed]',
        '    book.spec.ts:44:60',
        '    TimeoutError: locator.hover',
        '    canvas intercepts pointer events',
        '    ```',
    ].join('\n')));
    assert.match(plan, /Reader › copies  \[failed\]\n    Copy failed/);
    assert.doesNotMatch(plan, /unrelated retry error|\x1b|\/work\//);
    saved.firstFailures[0].scenario = saved.selected[0];
    assert.throws(() => readBrowser({ version: 1, suite: saved, files: [] }, 'digest', []), /Invalid/);
});

test('requires a final Chromium pass and binds nested Go evidence to that attempt', () => {
    const report = fixture(['publishes', 'flaky']);
    const entry = report.suites[0].suites[0].specs[0].tests[0];
    const annotation = { type: 'go-pass', description: 'example/boards TestPrepare' };
    entry.results.unshift({ status: 'failed', annotations: [annotation] });
    const read = () => browserSuite(scenarios(report), report, 'digest', false);
    assert.equal(read().goTests, undefined);
    entry.results.at(-1).annotations = [annotation, { type: 'other', description: 'unrelated' }];
    const collected = read();
    assert.deepEqual(collected.goTests, [{ scenario: collected.selected[0], name: annotation.description, action: 'pass' }]);
    assert.deepEqual(readBrowser({ version: 1, suite: collected, files: [] }, 'digest', []).suite, collected);
    collected.goTests[0].scenario = 'another publication';
    assert.throws(() => readBrowser({ version: 1, suite: collected, files: [] }, 'digest', []), /Invalid/);
    for (const status of ['skipped', 'failed', 'timedOut', undefined])
        assert.equal(browserOutcome({ status: 'expected', results: [{ status }] }), 'failed');
    assert.equal(browserOutcome({ status: 'expected', results: [] }), 'failed');
});

test('an attested execution never supplies missing counters or clears a partial measurement', () => {
    const cases = { ...suite, notSelected: [], goTests: [{ scenario: suite.selected[0], name: 'pkg TestOne', action: 'pass' }] };
    const status = (patch, files = []) => summarize({ elements: [] }, files, [{ ...cases, ...patch }]).status;
    assert.equal(status({}), 'complete');
    for (const patch of [{ skipped: 1 }, { notSelected: ['other'] }, { flaky: suite.selected }, { gaps: ['no scripts'] }])
        assert.equal(status(patch), 'partial');
    assert.equal(status({}, [{ reason: 'No Go coverage blocks', gap: 'No standalone profile' }]), 'partial');
    assert.equal(status({}, [{ status: 'unmeasured', reason: 'No JS counters' }]), 'partial');
    assert.equal(status({ failed: true }), 'failed');
});

test('validates source and fixture digests, including hidden store data', t => {
    const root = mkdtempSync(join(tmpdir(), 'browser coverage '));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const dir of ['tests', 'bin', 'data/.kiao-config']) mkdirSync(join(root, 'e2e', dir), { recursive: true });
    for (const file of ['package.json', 'package-lock.json', 'tsconfig.json', 'playwright.config.ts', 'data/.kiao-config/test.json'])
        writeFileSync(join(root, 'e2e', file), '{}');
    const digest = browserInputs(root, 'source');
    assert.notEqual(digest, browserInputs(root, 'other'));
    writeFileSync(join(root, 'e2e/data/.kiao-config/test.json'), '{"enabled":true}');
    assert.notEqual(digest, browserInputs(root, 'source'));
    assert.throws(() => readBrowser(data, 'stale', [source]), /changed inputs/);
    assert.throws(() => readBrowser(data, 'digest', []), /Invalid/);
    for (const patch of [
        { suite: { ...suite, passed: 20 } }, { files: [...data.files, ...data.files] },
        { suite: { ...suite, prerequisites: [{ name: 'PostgreSQL', image: 'fixture', missing: 42 }] } },
        { suite: { ...suite, flaky: [...suite.selected, ...suite.selected] } },
        { files: [{ file: source.file, detail: { ...detail, statements: [{ ...loc, hit: 'true' }] } }] },
        { files: [{ file: source.file, detail: { ...detail, branches: [{ ...loc, type: 'if', arm: 0 }] } }] },
    ]) assert.throws(() => readBrowser({ ...data, ...patch }, 'digest', [source]), /Invalid/);
});

test('reports a missing browser profile only for selections the temporary stack can exercise', () => {
    const browser = readBrowser(data, 'digest', [source]);
    assert.equal(selectedBrowserSuite(browser, [source]), suite);
    assert.equal(selectedBrowserSuite(browser, [{ file: 'other.go', suites: ['bin/kiao-launcher'] }]), undefined);
    const missing = selectedBrowserSuite(browser, [{ ...source, file: 'other.ts' }]);
    assert.match(missing.gaps[0], /No Playwright profile/);
    assert.deepEqual(suite.gaps, []);
});

test('imports hits once per source position, retains provenance and never changes a denominator', () => {
    const file = { ...source, detail, counts: counters('script', detail) };
    const additional = { ...detail, statements: [{ ...loc, hit: true, endColumn: 20 }],
        branches: [{ ...detail.branches[1], hit: true }, detail.branches[0]] };
    const browser = readBrowser({ ...data, files: [{ file: source.file, detail: additional }] }, 'digest', [file]);
    const result = withBrowser(file, browser);
    assert.deepEqual(result.counts.jsStatements, { covered: 1, total: 1 });
    assert.deepEqual(result.counts.jsBranches, { covered: 1, total: 2 });
    assert.deepEqual(result.detail.branches[1].hitBy, ['e2e/playwright']);
    assert.deepEqual(changedFile(result, [[5, 5]]).counts.jsLines, { covered: 1, total: 1 });
    assert.equal(result.status, 'partial');
    assert.equal(result.gap, undefined);
    assert.equal(file.detail.statements[0].hit, false);
    assert.equal(withBrowser(file, { files: new Map() }), file);
    const conflicted = withBrowser(file, { suite, files: new Map([[source.file,
        { ...detail, statements: [{ ...loc, column: 9, hit: true }] }]]) });
    assert.match(conflicted.gap, /unmatched/);
    assert.equal(conflicted.counts.jsStatements.covered, 0);
});

test('retains the two original Go contributors and rejects an incompatible browser block weight', () => {
    const block = { ...loc, weight: 3, hit: true, hitBy: ['library', 'worker'] };
    const file = { file: 'operation/credentialstore/file.go', language: 'go', suites: ['library', 'worker'],
        contributors: ['library', 'worker'], detail: { statements: [block], functions: [] } };
    const merge = weight => withBrowser(file, { suite, files: new Map([[file.file, { statements: [{ ...block, weight }] }]]) });
    assert.deepEqual(merge(3).detail.statements[0].hitBy, ['library', 'worker', 'e2e/playwright']);
    assert.match(merge(4).gap, /unmatched/);
    assert.deepEqual(merge(4).counts.goStatements, { covered: 3, total: 3 });
});

test('keeps unresolved collisions on each side and uses distinct extents for unambiguous callbacks', () => {
    const callback = (name, endColumn, hit = false) => ({ ...loc, name: '(anonymous_' + name + ')', endColumn, hit });
    const functions = [callback(1, 8), callback(2, 14), callback(3, 20), callback(4, 20)];
    const standalone = { ...source, detail: { ...detail, functions } };
    const extra = { ...detail, functions: [callback(7, 20, true), callback(8, 14), callback(9, 8, true)],
        branches: [{ ...detail.branches[0], branch: '5:3', hit: true }] };
    const browser = { suite: { ...suite, notSelected: [] }, files: new Map([[source.file, extra]]) };
    const merged = withBrowser(standalone, browser);
    assert.deepEqual(merged.counts.jsFunctions, { covered: 1, total: 4 });
    assert.deepEqual(merged.detail.functions.map(p => p.hit), [true, false, false, false]);
    assert.deepEqual(merged.counts.jsBranches, { covered: 0, total: 2 });
    assert.equal(merged.status, 'partial');
    assert.match(merged.gap, /6 unmatched.*ambiguous location/);
    const collisions = merged.unmatched.filter(item => item.kind === 'functions');
    assert.deepEqual(collisions.map(p => [p.side, p.endColumn, p.reason]), [
        ['standalone', 20, 'ambiguous location'], ['standalone', 20, 'ambiguous location'],
        ['playwright', 20, 'ambiguous location'],
    ]);
    assert.equal(merged.unmatched.at(-1).branch, '5:3');
    assert.equal(withBrowser(merged, browser), merged);
    assert.deepEqual(merged.detail.functions[0].hitBy, ['e2e/playwright']);
    assert.equal(standalone.detail.functions[0].hit, false);
    const summary = summarize({ elements: [] }, [merged], [browser.suite]);
    assert.equal(summary.status, 'partial');
    assert.equal(summary.files[0].gap, merged.gap);
    assert.ok(!('unmatched' in summary.files[0]));
});

test('a missing end cannot break a tie, and a missing baseline never receives hits', () => {
    const open = { ...loc, endColumn: undefined };
    const browser = { suite, files: new Map([[source.file, {
        statements: [{ ...open, hit: true }], functions: [], branches: [],
    }]]) };
    const result = withBrowser({ ...source, detail: { statements: [open, loc], functions: [], branches: [] } }, browser);
    assert.deepEqual(result.counts.jsStatements, { covered: 0, total: 2 });
    assert.equal(result.unmatched.length, 3);
    const missing = withBrowser({ ...source, status: 'unmeasured', reason: 'Missing Vitest result' }, browser);
    assert.equal(missing.detail, undefined);
    assert.equal(missing.counts, undefined);
    assert.match(missing.gap, /No standalone/);
    assert.equal(summarize({ elements: [] }, [missing], [suite]).status, 'failed');
});

test('includes actual fixtures and locks in the browser digest without following installed plugin caches', t => {
    const { symlinkSync } = require('node:fs');
    const root = mkdtempSync(join(tmpdir(), 'browser dependencies '));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const dir of ['tests', 'bin', 'data/plugin', 'cache/.vite', 'examples']) mkdirSync(join(root, 'e2e', dir), { recursive: true });
    for (const file of ['package.json', 'package-lock.json', 'tsconfig.json', 'playwright.config.ts'])
        writeFileSync(join(root, 'e2e', file), '{}');
    symlinkSync(join(root, 'e2e/cache'), join(root, 'e2e/data/plugin/node_modules'), 'dir');
    symlinkSync(join(root, 'e2e/examples'), join(root, 'e2e/data/examples'), 'dir');
    const digest = browserInputs(root, 'app');
    writeFileSync(join(root, 'e2e/cache/.vite/imports.js'), 'updated');
    assert.equal(browserInputs(root, 'app'), digest);
    writeFileSync(join(root, 'e2e/examples/demo.md'), 'test input');
    assert.notEqual(browserInputs(root, 'app'), digest);
    const updated = browserInputs(root, 'app');
    writeFileSync(join(root, 'e2e/package-lock.json'), '{"version":2}');
    assert.notEqual(browserInputs(root, 'app'), updated);
});
