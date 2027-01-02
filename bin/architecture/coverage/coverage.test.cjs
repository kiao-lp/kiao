const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { goProfile, vitestProfile, counters } = require('./profiles.cjs');
const { inventory, measuredFiles, summarize, enrich, sum, ratio } = require('./report.cjs');
const { selection, changedLines, changedFile, query } = require('./query.cjs');
const { plan } = require('../plan.cjs');

const root = 'operation/service';
const mod = { name: 'example/svc', root };
const path = root + '/part/feature.go';
const model = {
    elements: [{ id: 'service', root }, { id: 'part', parent: 'service' }, { id: 'library' }],
    modules: [mod], units: [
        { owner: 'part', kind: 'go-package', files: [path] },
        { owner: 'service', kind: 'go-package', files: [root + '/main.go'] },
        { owner: 'library', kind: 'script-file', files: ['reference/library/code.ts'] },
    ],
};
const profile = 'mode: set\n' +
    'example/svc/part/feature.go:1.2,3.6 3 0\n' +
    'example/svc/part/feature.go:1.2,3.6 3 1\n' +
    'example/svc/part/feature.go:4.1,5.1 1 0\n' +
    'example/svc/main.go:2.1,8.2 6 0\n';
const suite = { id: root, skipped: 0, failed: false };
const files = measuredFiles(inventory(model), new Map([[root, {
    suite, files: goProfile(mod, profile, 'example/svc/part/feature.go:1:\tTested\t75.0%\ntotal:\t(statements)\t30.0%'),
}]]));
const summary = summarize(model, files, [suite], '2026-12-20T10:00:00Z', 'test-digest');

test('counts each Go block once across test binaries and rolls direct and child files up by weight', () => {
    assert.deepEqual(files[0].detail.functions, [{ line: 1, name: 'Tested', percent: 75 }]);
    assert.deepEqual(summary.totals.part.goStatements, { covered: 3, total: 4 });
    assert.deepEqual(summary.totals.service.goStatements, { covered: 3, total: 10 });
    assert.deepEqual(summary.overall.goStatements, { covered: 3, total: 10 });
    assert.equal(ratio(files[1].counts.goStatements), '0.00% (0/6)');
    assert.equal(files[2].reason, 'No instrumented suite');
    assert.equal(summary.status, 'partial');
    assert.ok(!('detail' in summary.files[0]));
    assert.throws(() => goProfile(mod, 'mode: set\nbad\n', ''));
    assert.throws(() => goProfile(mod, 'mode: set\nother/x.go:3.2,4.5 1 0\n', ''));
});

test('keeps the dependency verdict independent of failed suites and renders the enriched snapshot offline', () => {
    const report = {
        ...model, scores: { service: { coupling: 0.5, cohesion: null }, part: {}, library: {} },
        status: 'forbidden', revision: { pins: {} }, coverage: { excluded: [], gaps: [], partial: [], goTarget: {} },
        rules: [], violations: [], runtime: [], relations: [], build: [], prerequisites: [], assembly: [], assemblies: [],
    };
    const failed = summarize(model, files, [{ ...suite, failed: true }], summary.date, 'test-digest');
    assert.equal(failed.status, 'failed');
    enrich(report, failed);
    assert.equal(report.status, 'forbidden');
    assert.equal(report.scores.service.goStatements, 0.3);
    assert.equal(report.scores.service.coupling, 0.5);
    assert.match(plan(report), /30\.00% \(3\/10\)/);
    assert.equal(summarize(model, files.slice(0, 2), [{ ...suite, skipped: 1 }]).status, 'partial');
    assert.equal(summarize(model, files.slice(0, 2), [suite]).status, 'complete');
    assert.equal(summarize(model, [{ reason: 'Missing Vitest result' }], []).status, 'failed');
});

test('keeps JS statements, branch arms, lines and functions distinct, including a never imported file', () => {
    const loc = line => ({ start: { line, column: 1 }, end: { line, column: 4 } });
    const map = vitestProfile('/checkout', 'exchange/dashboard', {
        a: {
            path: '/checkout/src/a.ts', s: { 0: 4, 1: 0 }, statementMap: { 0: loc(2), 1: loc(2) },
            f: { 0: 1 }, fnMap: { 0: { name: 'run', decl: loc(1) } },
            b: { 0: [1, 0] }, branchMap: { 0: { type: 'if', loc: loc(2), locations: [loc(2), loc(5)] } },
        },
        b: { path: '/checkout/src/b.ts', s: { 0: 0 }, statementMap: { 0: loc(1) }, b: {}, f: {} },
    });
    const a = map.get('exchange/dashboard/src/a.ts');
    assert.equal(a.branches[1].arm, 2);
    assert.equal(a.branches[1].line, 5);
    assert.equal(a.functions[0].name, 'run');
    assert.deepEqual(sum([...map.values()].map(detail => ({ counts: counters('script', detail) }))), {
        jsStatements: { covered: 1, total: 3 }, jsBranches: { covered: 1, total: 2 },
        jsFunctions: { covered: 1, total: 1 }, jsLines: { covered: 1, total: 2 },
    });
    assert.equal(ratio(counters('script', map.get('exchange/dashboard/src/b.ts')).jsBranches), '—');
});

test('scopes by parent and unique suffix, preserving denominators when printing only uncovered blocks', () => {
    assert.equal(selection(model, files, { component: 'service' }).length, 2);
    assert.deepEqual(selection(model, files, { component: 'part', file: 'feature.go' }), [files[0]]);
    assert.throws(() => selection(model, files, { component: 'unknown' }));
    assert.throws(() => selection(model, [...files, { file: 'other/feature.go' }], { file: 'feature.go' }));
    const selected = changedFile(files[0], [[2, 2], [5, 6]]);
    const result = query({ files: [selected] }, { uncovered: true });
    assert.deepEqual(result.totals.goStatements, { covered: 3, total: 4 });
    assert.equal(result.files[0].detail.statements.length, 1);
    assert.equal(result.files[0].detail.statements[0].line, 4);
    assert.equal(files[0].detail.statements.length, 2);
});

test('limits saved diff counts to edited blocks and excludes empty Go blocks from the list of gaps', () => {
    const selected = changedFile(files[0], [[2, 2]]);
    assert.deepEqual(selected.counts.goStatements, { covered: 3, total: 3 });
    selected.detail.statements.push({ line: 2, weight: 0, hit: false });
    const result = query({ files: [selected] }, { uncovered: true });
    assert.equal(result.files.length, 0);
    assert.deepEqual(result.totals.goStatements, { covered: 3, total: 3 });
});

test('diff covers indexed, unstaged and untracked lines from a nested checkout and ignores deletions', t => {
    const dir = mkdtempSync(join(tmpdir(), 'coverage git '));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const cwd = join(dir, 'base');
    mkdirSync(cwd);
    const git = (...args) => execFileSync('git', args, { cwd });
    git('init', '-q');
    const write = (file, content) => writeFileSync(join(cwd, file), content);
    write('a b.ts', 'a\nb\nc\nd\ne\n');
    write('other.ts', 'x\ny\n');
    git('add', '.');
    git('-c', 'user.email=test@example.com', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'start');
    write('a b.ts', 'a!\nb\nc\nd\ne\n');
    git('add', '.');
    write('a b.ts', 'a!\nb\nc\nd!\ne\n');
    write('new.ts', 'added\n');
    write('other.ts', 'y\n');
    const { changes } = changedLines(cwd, 'HEAD', ['a b.ts', 'new.ts', 'other.ts'].map(file => ({ file })));
    assert.deepEqual(changes.get('a b.ts'), [[1, 1], [4, 4]]);
    assert.deepEqual(changes.get('new.ts'), [[1, Infinity]]);
    assert.equal(changes.has('other.ts'), false);
});

test('the Pi extension and runtime guard require their own JS profiles, independently of Go results', () => {
    const { piSuite, piScripts } = require('./references.cjs');
    const scope = inventory({ modules: [], units: [{ owner: 'worker', kind: 'script-file', files: piScripts }] });
    assert.deepEqual(scope.map(f => f.suites), [[piSuite], [piSuite]]);
    const suite = { id: piSuite, failed: false, skipped: 0 };
    const zero = { statements: [{ line: 1, column: 1, end: 1, hit: false }], functions: [], branches: [] };
    const files = measuredFiles(scope, new Map([[piSuite, { suite, files: new Map([[piScripts[0], zero]]) }]]));
    assert.deepEqual(files[0].counts.jsStatements, { covered: 0, total: 1 });
    assert.equal(files[1].status, 'unmeasured');
    assert.equal(files[1].counts, undefined);
    assert.equal(summarize(model, files, [suite]).status, 'failed');
});
