const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { EventEmitter, once } = require('node:events');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { gzipSync } = require('node:zlib');
const { encode, decode } = require('@jridgewell/sourcemap-codec');
const { browserProfile, pageCaptures } = require('./browser-profile.cjs');
const { sourceLocations, anchorArrows } = require('./source-locations.mjs');
const { browserSuite, scenarios, readBrowser } = require('./playwright.cjs');
const { partialSuite } = require('./report.cjs');

function captureFixture(t, results, status = 'expected') {
    const dir = mkdtempSync(join(tmpdir(), 'page capture '));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const spec = { file: 'page.spec.ts', line: 3, id: 'case', title: 'opens a page',
        tests: [{ projectName: 'chromium', status, results }] };
    const report = { stats: { startTime: '2026-12-25T11:00:00Z' }, suites: [{ specs: [spec] }] };
    const cases = scenarios(report);
    const suite = browserSuite(cases, report, 'inputs', false);
    const write = (retry, data) => writeFileSync(join(dir, 'case-' + retry + '.json.gz'),
        Buffer.isBuffer(data) ? data : gzipSync(JSON.stringify(data)));
    const read = () => [...pageCaptures(dir, cases, suite)];
    return { suite, write, read, dir, cases };
}

const attempt = (retry = 0, status = 'passed') => ({ retry, status, annotations: [{ type: 'coverage-page' }] });

function measuredPage(t) {
    // Run the TypeScript fixture as CommonJS like Playwright, with no installed browser.
    const ts = require('typescript');
    const cwd = join(__dirname, '../../../e2e/tests');
    const code = ts.transpileModule(readFileSync(join(cwd, 'coverage.ts'), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
    }).outputText;
    const fixture = {};
    const env = {};
    require('node:vm').compileFunction(code, ['exports', 'require', '__dirname', 'process'])(fixture, require, cwd, { env });

    return async function run(use) {
        const result = { status: 'passed', annotations: [], retry: 0 };
        const { dir, suite, read } = captureFixture(t, [result]);
        env.E2E_COVERAGE_DIR = dir;
        const page = new EventEmitter();
        const client = new EventEmitter();
        const events = [];
        const sources = new Map();
        let scripts = [];
        page.url = () => 'about:blank';
        page.close = async () => events.push('close');
        page.isClosed = () => events.includes('close');
        page.context = () => ({ newCDPSession: async () => client });
        client.detach = async () => events.push('detach');
        client.send = async (method, params) => {
            if (method === 'Profiler.startPreciseCoverage') events.push('start');
            if (method === 'Debugger.getScriptSource') return { scriptSource: sources.get(params.scriptId) };
            if (method === 'Profiler.takePreciseCoverage') {
                events.push('collect');
                if (scripts instanceof Error) throw scripts;
                return { result: scripts.splice(0) };
            }
            if (method === 'Debugger.resume') {
                events.push('resume');
                client.emit('resumed');
            }
        };
        // Committing a new document discards all counters left in the old one.
        function navigate(document) {
            page.emit('request', { isNavigationRequest: () => true });
            client.emit('Page.frameNavigated', { frame: { url: 'http://localhost:3000/dashboard/' } });
            scripts = document instanceof Error ? document : document.map(({ url, source, functions }) => {
                const scriptId = String(sources.size);
                sources.set(scriptId, source);
                client.emit('Debugger.scriptParsed', { scriptId, url });
                return { scriptId, url, functions };
            });
        }
        async function leave() {
            const resumed = once(client, 'resumed');
            client.emit('Debugger.paused', { callFrames: [{ functionName: 'collectBeforeUnload' }] });
            await resumed;
        }
        await fixture.measurePage(page, () => use({ page, navigate, leave, close: () => fixture.closePage(page) }),
            { ...result, testId: 'case' });
        const captures = read();
        assert.equal(captures.length, 1);
        assert.equal(page.listenerCount('request'), 0);
        return { suite, events, entries: captures[0].entries };
    };
}

const script = { url: 'http://localhost:3000/dashboard/src/app.ts',
    source: 'start()', functions: [{ ranges: [{ startOffset: 0, endOffset: 7, count: 1 }] }] };

test('the page fixture collects once before close and detects a lost session or empty navigation', async t => {
    const run = measuredPage(t);
    const early = await run(({ navigate, close }) => {
        navigate([script]);
        return close();
    });
    assert.deepEqual(early.events, ['start', 'collect', 'detach', 'close']);
    assert.equal(early.suite.captures.beforeClose[0].scripts, 1);
    assert.deepEqual(early.suite.gaps, []);
    assert.match((await run(({ page }) => page.close())).suite.gaps[0], /closed before/);
    const lost = await run(({ page }) => page.emit('request', { isNavigationRequest: () => true }));
    assert.match(lost.suite.gaps[0], /after navigation/);
    const blank = await run(() => {});
    assert.equal(blank.suite.captures.empty[0].reason, 'Unused blank page');
    assert.deepEqual(blank.suite.gaps, []);
    const noSource = await run(({ navigate }) => navigate([{ ...script, source: undefined }]));
    assert.match(noSource.suite.gaps[0], /app\.ts · source bytes=0 · functions=1 .*retry 0/);
    const noFunctions = await run(({ navigate }) => navigate([{ ...script, functions: [] }]));
    assert.match(noFunctions.suite.gaps[0], /app\.ts · source bytes=7 · functions=0 .*retry 0/);
    assert.equal(noFunctions.suite.passed, 1);
});

test('a single attempt retains all documents and resumes only after reading their counters', async t => {
    const run = measuredPage(t);
    const { suite, events, entries } = await run(async ({ navigate, leave }) => {
        navigate([script, { ...script, url: script.url.replace('app.ts', 'one.ts') }]);
        await leave();
        navigate([script, { ...script, url: script.url.replace('app.ts', 'two.ts') }]);
    });
    assert.deepEqual(events, ['start', 'collect', 'resume', 'collect', 'detach']);
    assert.deepEqual(entries.map(entry => entry.file.split('/').at(-1)), ['app.ts', 'one.ts', 'app.ts', 'two.ts']);
    assert.equal(suite.captures.total, 1);
    assert.equal(suite.passed, 1);
    assert.deepEqual(suite.gaps, []);
});

test('a successful document cannot hide lost, empty or incomplete captures from the same attempt', async t => {
    const run = measuredPage(t);
    for (const [bad, reason] of [
        [new Error('session lost'), /Could not collect/],
        [[], /No application scripts/],
        [[{ ...script, source: '' }], /Incomplete V8 capture/],
    ]) {
        const partial = await run(async ({ navigate, leave, close }) => {
            navigate(bad);
            await leave();
            navigate([script]);
            await close();
        });
        assert.match(partial.suite.gaps[0], reason);
        assert.equal(partial.entries.length, 1);
        assert.equal(partial.suite.captures.beforeClose.length, 1);
    }
    const lost = await run(({ navigate }) => {
        navigate([script]);
        navigate([script]);
    });
    assert.match(lost.suite.gaps[0], /replaced before V8 collection/);
    const missingLast = await run(async ({ navigate, leave }) => {
        navigate([script]);
        await leave();
        navigate([]);
    });
    assert.equal(missingLast.entries.length, 1);
    assert.match(missingLast.suite.gaps[0], /No application scripts/);
});

test('a blank, unused fixture is explained without inventing a gap or changing the skip', t => {
    const { suite, write, read } = captureFixture(t, [attempt(0, 'skipped')], 'skipped');
    write(0, { entries: [], unused: true });
    assert.deepEqual(read()[0].entries, []);
    assert.deepEqual(suite.captures.empty, [{ scenario: suite.selected[0], retry: 0, reason: 'Unused blank page' }]);
    assert.equal(suite.skipped, 1);
    assert.deepEqual(suite.gaps, []);
    assert.equal(partialSuite(suite), true);
    const api = captureFixture(t, [{ retry: 0, status: 'passed' }]);
    assert.deepEqual(api.read(), []);
    assert.equal(api.suite.captures.total, 0);
    assert.equal(partialSuite(api.suite), false);
});

test('an early close retains its scripts and a lost prior attempt still limits a successful retry', t => {
    const { suite, write, read } = captureFixture(t, [attempt(0, 'failed'), attempt(1)], 'flaky');
    write(0, { entries: [], problem: 'Page closed before V8 collection' });
    write(1, { entries: [{ file: 'app.ts' }], beforeClose: true });
    assert.equal(read().length, 2);
    assert.equal(suite.captures.total, 2);
    assert.deepEqual(suite.captures.beforeClose, [{ scenario: suite.selected[0], retry: 1, scripts: 1 }]);
    assert.match(suite.gaps[0], /closed before V8.*opens a page.*retry 0/);
    assert.equal(suite.passed, 1);
    assert.deepEqual(suite.flaky, suite.selected);
    suite.captures.sourceBytes = 0;
    const profile = { version: 1, files: [], suite };
    assert.equal(readBrowser(profile, 'inputs', []).suite.passed, 1);
    suite.captures.beforeClose[0].scenario = 'unrelated';
    assert.throws(() => readBrowser(profile, 'inputs', []), /Invalid/);
});

test('missing, damaged and unexpected captures cannot fill a navigation gap', t => {
    const { suite, write, read } = captureFixture(t, [attempt(0, 'failed'), attempt(1, 'failed'), attempt(2)], 'flaky');
    write(0, { entries: [], unused: false });
    write(1, Buffer.from('truncated'));
    write(3, { entries: [{ file: 'wrong-attempt.ts' }] });
    assert.deepEqual(read().flatMap(capture => capture.entries), []);
    assert.equal(suite.captures.total, 1);
    assert.equal(suite.gaps.length, 4);
    assert.match(suite.gaps[0], /after navigation.*retry 0/);
    assert.match(suite.gaps[1], /Unreadable.*retry 1/);
    assert.match(suite.gaps[2], /Missing.*retry 2/);
    assert.match(suite.gaps[3], /no matching test attempt/);
});

test('rejects incomplete V8 ranges, missing code and maps for another checkout without credit', async t => {
    const { suite, write, dir, cases } = captureFixture(t, [attempt()]);
    const file = 'app.ts';
    writeFileSync(join(dir, file), 'start();');
    const map = { version: 3, sources: [file], sourcesContent: ['stop();'], mappings: 'AAAA' };
    const code = 'stop();\n//# sourceMappingURL=data:application/json;base64,' + Buffer.from(JSON.stringify(map)).toString('base64');
    const digest = createHash('sha256').update(code).digest('hex');
    const functions = [{ ranges: [{ startOffset: 0, endOffset: 7, count: 1 }] }];
    writeFileSync(join(dir, digest + '.js'), code);
    write(0, { entries: [
        { file, digest, functions: [{ ranges: [{ count: 1 }] }] },
        { file, digest: '0'.repeat(64), functions },
        { file, digest, functions },
    ] });
    const profiles = await browserProfile(dir, dir, [{ file, language: 'script' }], suite, cases);
    assert.equal(profiles.size, 0);
    assert.equal(suite.passed, 1);
    assert.match(suite.gaps[0], /Invalid.*opens a page/);
    assert.match(suite.gaps[1], /Missing or altered.*app.ts/);
    assert.match(suite.gaps[2], /Source map does not match app.ts/);
    assert.equal(partialSuite(suite), true);
});

test('separates nested arrows at verbatim source prefixes without crossing a source map segment', () => {
    const code = '\tuseEffect(() => () => cleanup(), []);';
    const source = '    ' + code.trim();
    const column = code.indexOf('cleanup');
    const start = source.indexOf('cleanup');
    const body = [column, 0, 0, start];
    const anchor = (original, row) => {
        const map = { sources: ['page.ts'], sourcesContent: [original], mappings: encode([row]) };
        anchorArrows(map, code);
        return decode(map.mappings)[0];
    };
    const first = [column - 12, 0, 0, start - 12], second = [column - 6, 0, 0, start - 6];
    assert.deepEqual(anchor(source, [body]), [first, second, body]);
    assert.deepEqual(anchor(source.replace('() =>', '(arg)'), [body]), [second, body]);
    const boundary = [column - 4, 0, 0, start - 4];
    assert.deepEqual(anchor(source, [boundary, body]), [boundary, body]);
    assert.deepEqual(anchor(source.replaceAll('() =>', '(arg)'), [body]), [body]);
});

test('isolates rewritten imports and preserves computed reads without adding a decision', () => {
    const code = 'import { table } from "./table";\nconst x = table[k];\nconst f = import("./lazy").then(load);\nimport.meta.env.BASE_URL;';
    const start = code.indexOf('table[k]');
    const end = code.indexOf(').then');
    const context = { parse: () => ({ type: 'Program', body: [
        { type: 'ImportDeclaration', specifiers: [{ local: { name: 'table' } }] },
        { type: 'VariableDeclarator', init: { type: 'MemberExpression', computed: true,
            object: { type: 'Identifier', name: 'table', start, end: start + 5 } } },
        { type: 'ImportExpression', source: { type: 'Literal', end } },
    ] }) };
    const transform = id => sourceLocations().transform.call(context, code, id);
    const result = transform('/base/exchange/dashboard/src/feature.ts');
    assert.equal(result.code, '\n' + code.replace('table[k]', '(0, table)[k]').replace(').then', '\n).then'));
    assert.deepEqual(result.map.sourcesContent, [code]);
    assert.equal(transform('/base/exchange/dashboard/src/feature.test.ts'), undefined);
    assert.equal(transform('/base/exchange/dashboard/node_modules/foo/index.js'), undefined);
});
