const test = require('node:test');
const assert = require('node:assert/strict');
const { goProfile, goText, counters, mergeProfiles, vitestProfile } = require('./profiles.cjs');
const { inventory, measuredFiles, summarize } = require('./report.cjs');
const { goOutcomes, vitestOutcomes } = require('./outcomes.cjs');
const { selection, savedSelection, changedFile } = require('./query.cjs');

const lib = { name: 'example/lib', root: 'operation/lib' };
const caller = { name: 'example/caller', root: 'operation/caller', dependencies: [lib.root] };
const file = lib.root + '/feature.go';
const model = {
    modules: [lib, caller],
    elements: [{ id: 'lib' }, { id: 'caller' }],
    units: [{ owner: 'lib', kind: 'go-package', files: [file] }],
};
const results = (a, b) => new Map([[lib.root, a], [caller.root, b]].map(([id, profile]) =>
    [id, { suite: { id, skipped: 0 }, files: goProfile([lib, caller], 'mode: set\n' + profile) }]));

test('file, component and diff use callers and count each Go block and weight only once', () => {
    const available = inventory(model);
    for (const options of [{ file: 'feature.go' }, { component: 'lib' }]) {
        assert.deepEqual(selection(model, available, options)[0].suites, [lib.root, caller.root]);
    }
    const runs = results('example/lib/feature.go:1.1,2.2 3 1\nexample/lib/feature.go:3.1,4.2 1 0\n',
        'example/lib/feature.go:3.1,4.2 1 1\nexample/lib/feature.go:1.1,2.2 3 1\n');
    const [merged] = measuredFiles(available, runs);
    assert.deepEqual(merged.counts.goStatements, { covered: 4, total: 4 });
    assert.deepEqual(merged.detail.statements.map(p => p.hitBy), [[lib.root, caller.root], [caller.root]]);
    assert.deepEqual(changedFile(merged, [[4, 4]]).counts.goStatements, { covered: 1, total: 1 });
    const union = goProfile(lib, goText(lib, [merged])).get(file);
    assert.deepEqual(counters('go', union), merged.counts);
    runs.get(caller.root).suite.skipped++;
    assert.equal(measuredFiles(available, runs)[0].status, 'partial');
});

test('replays only a matching selection with every relevant suite exactly once', () => {
    const scope = inventory(model);
    const primary = { id: lib.root }, consumer = { id: caller.root };
    const saved = { inputs: 'same', files: scope, suites: [primary, consumer, { id: 'unrelated', failed: true }] };
    assert.deepEqual(savedSelection(saved, scope, 'same'), { files: scope, suites: [primary, consumer] });
    assert.throws(() => savedSelection(saved, scope, 'different'), /inputs changed/);
    for (const change of [
        { suites: [primary] }, { suites: [consumer, consumer] }, { files: [] },
        { files: [{ file, suites: [lib.root] }] }, { files: [{ file, suite: lib.root }] },
    ]) assert.throws(() => savedSelection({ ...saved, ...change }, scope, 'same'), /Incompatible coverage scope/);
});

test('conflicting weights never create extra Go statements or hide an incompatible scope', () => {
    const a = 'example/lib/feature.go:1.1,2.2 3 0\n';
    const b = 'example/lib/feature.go:1.1,2.2 4 1\n';
    assert.throws(() => goProfile(lib, 'mode: set\n' + a + b), /Conflicting/);
    const files = measuredFiles(inventory(model), results(a, b));
    assert.deepEqual(files[0].counts.goStatements, { covered: 0, total: 3 });
    assert.match(files[0].gap, /Incompatible/);
    assert.equal(summarize(model, files, []).status, 'partial');
});

test('Dashboard and the catalogued MCP map back to the same worker sources, independent of the export path', () => {
    const path = 'reference/kiao-worker/src/utils.ts';
    const [entry] = inventory({ modules: [], units: [{ owner: 'kiao-worker', files: [path] }] });
    assert.deepEqual(entry.suites, ['exchange/dashboard', 'reference/kiao-mcp']);
    const loc = (column) => ({ start: { line: 3, column }, end: { line: 3, column: column + 1 } });
    const sources = entry.suites.map((id, i) => {
        const cwd = i ? '/base/dist/tmp/agentic-resources/mcp-kiao' : '/base/exchange/dashboard';
        const data = { path: (i ? cwd : '/base') + '/' + path, statementMap: { 7: loc(i), 9: loc(1 - i) }, s: { 7: 1, 9: 0 },
            f: { 8: i }, fnMap: { 8: { name: 'quote', decl: loc(0) } },
            b: { 3: [i, 1 - i] }, branchMap: { 3: { type: 'if', loc: loc(0), locations: [loc(0), loc(0)] } } };
        return { id, detail: vitestProfile(cwd, id, { data }, '/base').get(path) };
    });
    const merged = mergeProfiles('script', sources);
    assert.deepEqual(counters('script', merged), {
        jsStatements: { covered: 2, total: 2 }, jsLines: { covered: 1, total: 1 },
        jsFunctions: { covered: 1, total: 1 }, jsBranches: { covered: 2, total: 2 },
    });
    assert.deepEqual(merged.branches[0].hitBy, ['reference/kiao-mcp']);
    const [partial] = measuredFiles([entry], new Map(sources.map(({ id, detail }, i) =>
        [id, { suite: { id }, files: new Map(i ? [] : [[path, detail]]) }])));
    assert.equal(partial.status, 'partial');
    assert.deepEqual(partial.contributors, ['exchange/dashboard']);
    assert.match(partial.gap, /Missing Vitest result from reference\/kiao-mcp/);
    sources[1].detail.functions[0].column++;
    assert.equal(mergeProfiles('script', sources), undefined);
});

test('distinguishes the outer else and the implicit else of a nested if when providers reorder them', () => {
    const loc = line => ({ start: { line, column: 0 }, end: { line: 8, column: 1 } });
    const outer = { type: 'if', loc: loc(3), locations: [loc(3), loc(5)] };
    const nested = { type: 'if', loc: loc(5), locations: [loc(5), { start: {}, end: {} }] };
    const source = (id, order) => {
        const entry = { path: '/src/nested.ts', s: {}, f: {}, branchMap: order, b: [[0, 1], [0, 0]] };
        return { id, detail: vitestProfile('/src', 'app', { entry }).get('app/nested.ts') };
    };
    const merged = mergeProfiles('script', [source('one', [outer, nested]), source('two', [nested, outer])]);
    const arms = merged.branches.filter(p => p.arm === 2);
    assert.deepEqual(arms.map(p => [p.branch, p.line, p.hitBy]), [['3:1', 5, ['one']], ['5:1', 5, ['two']]]);
    assert.deepEqual(counters('script', merged).jsBranches, { covered: 2, total: 4 });
    assert.equal(mergeProfiles('script', [source('one', [outer, outer]), source('two', [outer, outer])]), undefined);
});

test('counts skipped cases and failures by name without counting package skips or exposing logs', () => {
    const events = [
        { Action: 'skip' }, { Test: 'A', Action: 'pass' },
        { Test: 'B', Action: 'output', Output: '  a_test.go:12: requires Docker\n' },
        { Test: 'B', Action: 'output', Output: '--- SKIP: B (0.00s)' }, { Test: 'B', Action: 'skip' },
        { Test: 'C', Action: 'output', Output: 'private output' }, { Test: 'C', Action: 'fail' },
        { Test: 'D', Action: 'run' },
    ];
    const suite = goOutcomes(events.map(e => JSON.stringify({ Package: 'pkg', ...e })).join('\n'));
    assert.deepEqual(suite, { available: 4, passed: 1, skipped: 1, omissions: [{ name: 'pkg B', reason: 'requires Docker' }],
        failures: ['pkg C'], interrupted: ['pkg D'], successes: ['pkg A'] });
    const js = vitestOutcomes({ testResults: [{ assertionResults: [
        { fullName: 'pending example', status: 'todo' }, { fullName: 'working example', status: 'passed' },
    ] }] }, '/checkout');
    assert.equal(js.available, 2);
    assert.equal(js.passed, 1);
    assert.deepEqual(js.omissions, [{ name: 'pending example', reason: 'Vitest todo' }]);
});

test('retains a Vitest file load failure alongside passing cases', () => {
    const directory = '/export/agentic-resources/mcp-kiao';
    const project = 'reference/kiao-mcp';
    const file = 'src/tools-hybridflow.test.ts';
    const diagnostic = "Cannot find module '../../../testdata/hybridflow/calls.json' imported from ";
    const result = vitestOutcomes({ testResults: [
        { name: directory + '/' + file, status: 'failed', assertionResults: [],
            message: '\x1b[31m' + diagnostic + directory + '/' + file + '\x1b[0m' },
        { name: directory + '/src/server.test.ts', status: 'passed',
            assertionResults: [{ fullName: 'starts the server', status: 'passed' }] },
    ] }, directory, project);
    assert.deepEqual(result, {
        available: 1, passed: 1, skipped: 0, omissions: [], failures: [], interrupted: [],
        failedFiles: [{ file: project + '/' + file, message: diagnostic + project + '/' + file }],
    });
});
