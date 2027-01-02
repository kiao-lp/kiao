const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { collect, snapshot } = require('./collect.cjs');
const { definition, classify } = require('./model.cjs');
const { projects, dependencies } = require('./nx-plugin.cjs');
const { evaluate, scores } = require('./evaluate.cjs');
const { checkCalls, exerciseClient } = require('./runtime.cjs');
const { inputs } = require('./scripts.cjs');
const { checkScripts } = require('./script-probes.cjs');
const { plan } = require('./plan.cjs');
const base = require('../../architecture.json');

const pluginEntries = require('../../exchange/dashboard/src/plugins/catalogue.json')
    .map(({ id }) => `exchange/dashboard/src/plugins/${id}/index.tsx`);
const baseModel = definition({ layers: ['.'], plugins: [], sources: pluginEntries },
    file => readFileSync(join(__dirname, '../..', file), 'utf8'), assert.fail);
const importStatus = (from, to) => classify(baseModel, from, to).status;

test('Dashboard assembles plugins without importing them or exposing its entry point to core and kit', () => {
    assert.equal(importStatus('dashboard.core', 'dashboard.kit'), 'forbidden');
    assert.equal(importStatus('dashboard.kit', 'dashboard.core'), 'allowed');
    for (const part of ['dashboard.core', 'dashboard.kit']) {
        assert.equal(importStatus(part, 'dashboard'), 'forbidden');
        assert.equal(importStatus('dashboard', part), 'allowed');
        assert.equal(importStatus('plugin.hybridflow', part), 'allowed');
    }
    for (const plugin of baseModel.byId.values()) {
        if (plugin.kind !== 'plugin') continue;
        for (const from of ['dashboard', 'dashboard.core', 'dashboard.kit']) {
            assert.equal(importStatus(from, plugin.id), 'forbidden', from + ' → ' + plugin.id);
        }
    }
});

test('only worker.app assembles the worker services', () => {
    assert.equal(importStatus('worker', 'worker.app'), 'allowed');
    assert.equal(importStatus('worker.app', 'worker'), 'forbidden');
    for (const part of ['worker.core', 'worker.files', 'worker.runner', 'worker.toolbox']) {
        assert.equal(importStatus('worker', part), 'forbidden', part);
        assert.equal(importStatus('worker.app', part), 'allowed', part);
    }
});

test('Hybridflow calls public APIs without importing their implementations', () => {
    const from = 'plugin.hybridflow';
    for (const to of ['worker.runner', 'agentic-resource-manager']) {
        assert.ok(baseModel.runtime.some(call => call.from === from && call.to === to), to);
        assert.equal(importStatus(from, to), 'forbidden', to);
    }
});

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'kiao boundaries '));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const inventory = { root, layers: ['.'], sources: [], modules: [], plugins: [], pins: {}, pinned: {}, missing: [] };
    function write(file, value) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
        if (file.endsWith('go.mod')) inventory.modules.push(file);
        if (/\.(go|ts|tsx|java|kt|dart)$/.test(file) && !inventory.sources.includes(file)) inventory.sources.push(file);
    }
    const elements = base.elements.filter(e =>
        ['dashboard', 'dashboard.core', 'worker', 'worker.core', 'worker.files', 'worker.runner', 'gitidentity'].includes(e.id));
    const data = { version: 1, id: 'example', elements, runtime: [], rules: [
        { id: 'worker.families', from: ['worker.files', 'worker.runner'], within: 'worker', only: ['worker.core'] },
        { id: 'dashboard.plugins', from: ['@plugin'], within: 'dashboard', only: ['dashboard.core'] },
        { id: 'shared.identity', from: ['worker'], allow: ['gitidentity'] },
    ] };
    write('architecture.json', data);
    for (const file of ['nx.json', 'package-lock.json', 'project.json', 'reference/project.json']) write(file, {});
    write('exchange/dashboard/tsconfig.paths.json', { compilerOptions: { paths: { '@/*': ['./src/*'] } } });
    write('exchange/dashboard/src/plugins/catalogue.json', [
        { id: 'activity-log', description: 'Activity' }, { id: 'text-edit', description: 'Text' },
    ]);
    write('exchange/dashboard/src/core/api.ts', 'export const version = 1;');
    const activity = 'exchange/dashboard/src/plugins/activity-log/index.tsx';
    write(activity, "import '@/core/api'; // import('../text-edit')");
    write('exchange/dashboard/src/plugins/text-edit/index.tsx', 'export const editor = true;');
    write('operation/worker/go.mod', 'module kiao/worker\n');
    write('operation/gitidentity/go.mod', 'module kiao/gitidentity\n');
    write('operation/gitidentity/identity.go', 'package gitidentity');
    write('operation/worker/internal/core/data.go', 'package core\nimport _ "kiao/gitidentity"');
    write('operation/worker/internal/hybridflow-runner/run.go', 'package runner');
    const files = 'operation/worker/internal/files/files.go';
    write(files, 'package files\n/* import "kiao/worker/internal/hybridflow-runner" */\nimport _ "kiao/worker/internal/core"');
    write(files.replace('.go', '_test.go'), 'package files\nimport _ "kiao/worker/internal/hybridflow-runner"');
    const scan = (samples = []) => {
        const snapshot = { ...collect(inventory), base: '' };
        const nodes = Object.fromEntries(Object.values(projects(snapshot)).map(data => [data.name, { name: data.name, data }]));
        const projectFileMap = Object.fromEntries(Object.keys(nodes).map(id =>
            [id, snapshot.units.filter(u => u.owner === id).flatMap(u => u.files.map(file => ({ file })))]));
        const edges = dependencies(snapshot, { projectFileMap });
        const graph = { nodes, dependencies: Object.groupBy(edges, e => e.source) };
        return { report: evaluate(snapshot, graph, [...(snapshot.requests || []), ...samples]), graph };
    };
    return { write, files, activity, data, inventory, scan };
}

test('source evidence ignores tests and comments and projects a real Go module dependency', t => {
    const { scan } = fixture(t);
    const { report, graph } = scan();
    assert.equal(report.status, 'conformant');
    assert.equal(report.imports.length, 3);
    assert.deepEqual(report.relations.find(r => r.rule === 'worker.families').evidence,
        { file: 'operation/worker/internal/files/files.go', line: 3, specifier: 'kiao/worker/internal/core' });
    assert.ok(graph.dependencies.worker.some(d => d.target === 'gitidentity'));
    assert.equal(report.scores.worker.units, 3);
    assert.equal(report.scores.worker.internal, 1);
    assert.equal(report.scores.worker.outgoing, 1);
    assert.equal(report.scores['worker.files'].outgoing, 1);
    assert.equal(report.scores['worker.runner'].cohesion, null);
    assert.equal(report.scores['worker.runner'].coupling, null);
});

test('forbidden Go and dynamic plugin imports retain both endpoints, rules, type and locations', t => {
    const { scan, files, activity, write } = fixture(t);
    write(files, 'package files\nimport (\n _ "kiao/worker/internal/hybridflow-runner"\n)');
    write(activity, "// import('../noise')\nconst load = () => import('../text-edit/index.js');");
    const { report, graph } = scan();
    assert.equal(report.status, 'forbidden');
    assert.deepEqual(report.violations.map(v => [v.from, v.to, v.rule, v.file, v.line, v.type]), [
        ['worker.files', 'worker.runner', 'worker.families', files, 3, 'static'],
        ['plugin.activity-log', 'plugin.text-edit', 'dashboard.plugins', activity, 2, 'dynamic'],
    ]);
    assert.ok(graph.dependencies['plugin.activity-log'].some(d => d.target === 'plugin.text-edit' && d.type === 'dynamic'));
    const rendered = plan(JSON.parse(JSON.stringify(report)));
    for (const expected of [report.revision.inputs, 'worker.families', activity + ':2', 'plugin.text-edit', 'Activity']) {
        assert.ok(rendered.includes(expected), expected);
    }
});

test('an uncovered pair and unresolved imports never produce a conformant verdict', t => {
    const { scan, write, activity, data } = fixture(t);
    data.rules.pop();
    write('architecture.json', data);
    write(activity, "import './absent'; import(name);");
    const { report } = scan();
    assert.equal(report.status, 'partial');
    assert.equal(report.coverage.reviews, 1);
    assert.deepEqual(report.coverage.gaps.map(g => g.kind), ['unresolved', 'computed-import']);
    assert.equal(report.violations.length, 0);
});

test('orphan files, ambiguous ownership and empty components fail coverage separately', t => {
    const { scan, write, data } = fixture(t);
    write('exchange/dashboard/src/plugins/unregistered/index.tsx', 'export default true;');
    data.elements.push({ id: 'copy', root: 'operation/worker/internal/files', kind: 'library', description: 'Overlap' });
    write('architecture.json', data);
    const { report } = scan();
    assert.equal(report.status, 'incomplete');
    assert.equal(report.violations.length, 0);
    for (const key of ['empty', 'overlap', 'orphan']) assert.ok(report.coverage.gaps.some(g => g.kind === key), key);
});

test('definition rejects unknown IDs, unsupported versions and duplicate rules', t => {
    const { scan, write, data } = fixture(t);
    write('architecture.json', { ...data, version: 2 });
    assert.throws(scan, /version/);
    write('architecture.json', { ...data, rules: [...data.rules, data.rules[0]] });
    assert.throws(scan, /Duplicate architecture ID/);
    data.rules[0].from.push('unknown');
    write('architecture.json', data);
    assert.throws(scan, /Unknown architecture element/);
});

test('three units, two unordered pairs, three directed internal links and two outgoing links', () => {
    const elements = [{ id: 'A' }, { id: 'B' }];
    const units = ['a', 'b', 'c', 'x'].map(id => ({ id, owner: id === 'x' ? 'B' : 'A' }));
    const imports = ['ab', 'ab', 'ba', 'bc', 'ax', 'cx', 'xa', 'aa'].map(([source, target]) => ({
        source, target, from: source === 'x' ? 'B' : 'A', to: target === 'x' ? 'B' : 'A',
    }));
    const s = scores(elements, units, imports);
    assert.deepEqual(s.A, {
        units: 3, pairs: 2, possible: 3, cohesion: 2 / 3,
        internal: 3, outgoing: 2, incoming: 1, total: 5, coupling: 2 / 5,
        consumers: ['B'], dependencies: ['B'], neighbours: 1,
    });
    assert.equal(s.B.cohesion, null);
    assert.equal(s.B.coupling, 1);
});

test('a library sees one consuming container even when two components import it', () => {
    const elements = [{ id: 'app', kind: 'container' }, { id: 'left', parent: 'app' },
        { id: 'right', parent: 'app' }, { id: 'lib', kind: 'library' }];
    const units = ['left', 'right', 'lib'].map(id => ({ id, owner: id }));
    const imports = ['left', 'right'].map(from => ({ source: from, from, target: 'lib', to: 'lib' }));
    const s = scores(elements, units, imports);
    assert.deepEqual(s.app.dependencies, ['lib']);
    assert.deepEqual(s.lib.consumers, ['app']);
    assert.equal(s.lib.neighbours, 1);
    assert.equal(s.lib.incoming, 2);
    assert.deepEqual(s.left.dependencies, ['lib']);
});

test('runtime compares configuration-specific requests with provider registrations', () => {
    const runtime = base.runtime.filter(c => c.from === 'worker.runner' && c.route === 'GET /agents/{id}');
    const routes = runtime.map(c => ({ owner: c.to, route: c.route, file: 'handler.go', line: 12 }));
    const report = { elements: base.elements, runtime, routes, coverage: { gaps: [] } };
    const requests = runtime.map(c => ({ probe: c.probe, from: c.from, to: c.to, route: 'GET /agents/sample',
        origin: 'http://' + c.to, file: 'architecture_test.go', line: 1 }));
    assert.deepEqual(checkCalls(report, requests).map(c => c.status), ['verified', 'verified']);
    requests[1].to = requests[0].to;
    assert.equal(checkCalls(report, requests)[1].status, 'forbidden');
    routes.shift();
    assert.equal(checkCalls(report, requests)[0].status, 'forbidden');
    assert.equal(checkCalls(report, [])[0].status, 'unverified');
    assert.equal(report.coverage.gaps[0].kind, 'missing-probe');
});

test('an assembly supplies plugin metadata and action contracts without changing the base', t => {
    const { scan, write, inventory } = fixture(t);
    inventory.layers.push('extension');
    inventory.plugins.push('extension/browser');
    write('extension/browser/package.json', { kiaoPlugin: { id: 'example', description: 'External plugin' } });
    write('extension/browser/index.tsx', "import('../../exchange/dashboard/src/plugins/text-edit');");
    write('extension/architecture.json', {
        version: 1, id: 'extension',
        elements: [{ id: 'speech', kind: 'container', root: 'speech', description: 'Synthesizes speech' }],
        rules: [],
        runtime: [{ id: 'speak', from: 'worker.files', to: 'speech', when: 'Speech enabled',
            manifest: 'actions.json', origin: 'http://speech' }],
    });
    write('extension/speech/routes.ts', "app.use('/actions', router);\nrouter.post('/read', read);");
    const manifest = provider => write('extension/actions.json', { actions: [{ id: 'read', provider }] });
    manifest('http://speech/actions/read');
    const { report } = scan();
    assert.deepEqual(report.violations.map(v => [v.rule, v.from, v.to, v.type]),
        [['dashboard.plugins', 'plugin.example', 'plugin.text-edit', 'dynamic']]);
    assert.equal(report.runtime[0].status, 'verified');
    assert.deepEqual(report.runtime[0].evidence.map(e => e.pointer || e.line), ['/actions/0/provider', 1, 2]);
    manifest('http://wrong/actions/read');
    const violation = scan().report.violations.find(v => v.rule === 'speak');
    assert.equal(violation.file, 'extension/actions.json');
    assert.equal(violation.pointer, '/actions/0/provider');
    assert.match(violation.detail, /http:\/\/wrong/);
    manifest('http://speech/actions/read');
    write('extension/speech/routes.ts', "app.use('/actions', router);\n// router.post('/read', read);");
    assert.equal(scan().report.runtime[0].status, 'forbidden');
});

test('local JVM and Dart directives yield separate units and retain partial coverage', t => {
    const { scan, write, data } = fixture(t);
    data.elements.push({ id: 'mobile', kind: 'container', root: 'mobile', description: 'Mobile client' });
    write('architecture.json', data);
    write('mobile/Data.java', 'package kiao.model;\npublic class Data {}');
    write('mobile/Screen.kt', 'package kiao.app\nimport kiao.model.Data\nimport kiao.model.*');
    write('mobile/pubspec.yaml', 'name: sample');
    write('mobile/lib/data.dart', 'class Data {}');
    write('mobile/lib/app.dart', "import 'package:sample/data.dart';");
    const { report } = scan();
    assert.equal(report.status, 'partial');
    assert.deepEqual(report.coverage.gaps.map(g => g.detail), ['kiao.model.*']);
    assert.equal(report.scores.mobile.units, 4);
    assert.equal(report.scores.mobile.internal, 2);
    assert.ok(report.coverage.partial.length);
});

test('the matrix distinguishes a forbidden boundary from an actual violation', t => {
    const { scan } = fixture(t);
    const { report } = scan();
    const decision = (from, to) => report.boundaries.find(b => b.from === from && b.to === to);
    assert.deepEqual(decision('worker.files', 'worker.runner'), {
        from: 'worker.files', to: 'worker.runner', status: 'forbidden', rule: 'worker.families',
    });
    assert.equal(decision('worker.files', 'worker.core').status, 'allowed');
    assert.equal(decision('worker.files', 'worker.files'), undefined);
    assert.equal(decision('worker.files', 'dashboard'), undefined);
    assert.equal(report.violations.length, 0);
});

test('a failed attempt stays visible, and publishing rotates only generated snapshots', t => {
    const { existsSync, readdirSync, utimesSync } = require('node:fs');
    const { begin, publish } = require('./publish.cjs');
    const { scan, inventory } = fixture(t);
    const { report } = scan();
    const dir = join(inventory.root, 'output');
    const pending = join(dir, 'evaluation-pending');
    const history = join(dir, 'history');
    const latest = join(dir, 'report.json');
    publish(dir, report);
    begin(dir);
    assert.ok(existsSync(pending));
    assert.equal(JSON.parse(readFileSync(latest)).status, report.status);
    mkdirSync(history);
    writeFileSync(join(history, 'notes.json'), '{}');
    for (let i = 0; i < 11; i++) {
        utimesSync(latest, 1700000000 + i, 1700000000 + i);
        publish(dir, { ...report, status: 'forbidden' });
    }
    assert.equal(existsSync(pending), false);
    assert.equal(readdirSync(history).length, 11);
    assert.ok(existsSync(join(history, 'notes.json')));
    assert.ok(!existsSync(join(history, 'report-1700000000000.json')));
    assert.equal(JSON.parse(readFileSync(join(history, 'report-1700000001000.json'))).status, 'forbidden');
    assert.equal(JSON.parse(readFileSync(latest)).status, 'forbidden');
});

test('classifies the Dashboard Prettier file as tooling and keeps executable worker scripts', t => {
    const { inventory, write, scan } = fixture(t);
    const config = 'exchange/dashboard/.prettierrc.cjs';
    const guard = 'operation/worker/internal/toolbox/install/pi/kiao-node-check.cjs';
    for (const file of [config, guard]) {
        inventory.sources.push(file);
        write(file, 'module.exports = {};');
    }
    const { report } = scan();
    assert.ok(report.coverage.excluded.some(e => e.file === config && e.reason === 'tooling'));
    assert.ok(report.units.some(unit => unit.files.includes(guard)));
});

test('the six browser, store and pinned tool operations have independent client and provider evidence', () => {
    const input = snapshot();
    const samples = exerciseClient(input);
    const targets = {
        'browser.documents': ['GET /list', 'worker.files'],
        'browser.boards': ['GET /boards', 'store.adapters'],
        'browser.runner': ['GET /hybridflow-runner/conversations', 'worker.runner'],
        'browser.agents': ['GET /agents', 'resources.adapters'],
        'store.agents': ['GET /agents/sample', 'resources.adapters'],
        'tools.documents': ['GET /list', 'worker.files'],
    };
    const run = (id, requests = samples, routes = input.routes) => {
        const runtime = input.runtime.filter(call => call.id === id);
        const report = { elements: input.elements, runtime, routes, coverage: { gaps: [] } };
        return checkCalls(report, requests)[0];
    };
    const change = (probe, fields) => samples.map(s => s.probe === probe ? { ...s, ...fields } : s);
    for (const [id, [route, owner]] of Object.entries(targets)) {
        const call = run(id);
        assert.equal(call.status, 'verified', id);
        assert.equal(call.observed.route, route);
        assert.equal(call.observed.provider, owner);
        assert.equal(call.evidence.at(-1).owner, owner);
        assert.ok(call.evidence.every(e => e.file && e.line > 0));
        assert.equal(run(id, change(call.probe, { origin: 'http://wrong' })).status, 'forbidden', id);
        assert.equal(run(id, change(call.probe, { route: 'DELETE /wrong' })).status, 'forbidden', id);
        assert.equal(run(id, samples, input.routes.filter(r => r.owner !== owner)).status, 'forbidden', id);
        assert.equal(run(id, samples.filter(s => s.probe !== call.probe)).status, 'unverified', id);
    }
    assert.equal(run('browser.runner').observed.browser, 'GET /api/files/hybridflow-runner/conversations');
    assert.equal(run('browser.runner', samples, [{ owner: 'worker.files', route: targets['browser.runner'][0],
        file: 'wrong.go', line: 1 }]).status, 'forbidden');
    assert.equal(run('browser.boards', change('heartbeat', { origin: 'http://elsewhere' })).status, 'forbidden');
    assert.equal(run('browser.agents', samples.filter(s => s.probe !== 'agents-proxy')).status, 'unverified');
    assert.equal(run('browser.agents', change('agents-proxy', { incoming: 'GET /wrong' })).status, 'forbidden');
    assert.ok(input.revision.pins['reference/kiao-mcp']);
    assert.ok(run('tools.documents').evidence[0].file.endsWith('tools-files.ts'));
    assert.equal(input.assemblyImports.entries.length, pluginEntries.length);
});

test('missing or ambiguous captures block the verdict, a conflicting worker route is forbidden', t => {
    const { data, write, files, scan } = fixture(t);
    data.runtime.push({ id: 'list', from: 'dashboard', to: 'worker', when: 'List documents', probe: 'list', route: 'GET /list' });
    write('architecture.json', data);
    const sample = { file: 'client.ts', line: 1, from: 'dashboard', to: 'worker', origin: 'http://worker',
        probe: 'list', route: 'GET /list' };
    for (const requests of [[], [sample, sample], [{ ...sample, file: undefined }]]) {
        const { report } = scan(requests);
        assert.equal(report.status, 'incomplete');
        assert.equal(report.runtime[0].status, 'unverified');
        assert.ok(report.coverage.gaps.some(g => g.blocking && g.kind === 'missing-probe'));
    }
    write(files, 'package files\nfunc (s *Service) Routes() []httpkit.Route { return []httpkit.Route{\n' +
        '  {Pattern: "POST /list", Handler: s.List}, // GET /list\n} }');
    const { report } = scan([sample]);
    assert.equal(report.status, 'forbidden');
    assert.equal(report.violations[0].rule, 'list');
    assert.match(report.runtime[0].detail, /Missing provider route/);
});

const loader = 'exchange/dashboard/src/core/extensibility/assembly/pluginAssembly.ts';
const dashboardSource = path => readFileSync(join(__dirname, '../..', path), 'utf8');

function browserInput() {
    const input = inputs({ model: baseModel, inventory: { pins: {} }, owners: { get: baseModel.owner },
        read: dashboardSource, exists: () => true });
    input.probes = input.probes.filter(probe => probe.startsWith('browser.'));
    return input;
}

test('a missing Vite binding reports the configuration failure once and leaves browser calls unverified', async () => {
    const input = browserInput();
    const config = input.sources['vite.config.ts'];
    config.text = "import './vite-plugins/unbound.ts';\n" + config.text;
    const { requests, issues } = await checkScripts(input);
    assert.deepEqual(requests, []);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].file, config.file);
    assert.match(issues[0].detail, /No probe binding for .*unbound\.ts/);
});

test('a changed browser base, Vite rewrite and client method survive capture', async () => {
    const input = browserInput();
    const replace = (path, from, to) => {
        const source = input.sources[path];
        source.text = source.text.replace(from, to);
    };
    replace('src/core/files/service/workerClient.ts', "'/api/files'", "'https://other.example.com/api/files'");
    replace('vite.config.ts', "'/agentic-resources-api'", "'/wrong-proxy'");
    replace('service/HybridflowClient.ts', "('GET', `/boards", "('POST', `/boards");
    const { requests, issues } = await checkScripts(input);
    assert.deepEqual(issues, []);
    const sample = id => requests.find(r => r.probe === id);
    assert.equal(sample('browser.documents').origin, 'https://other.example.com');
    assert.equal(sample('browser.agents').route, 'GET /wrong-proxy/agents');
    assert.equal(sample('browser.boards').route, 'POST /hybridflow-store-api/boards');
});

function assemblyFixture(t) {
    const example = fixture(t);
    const { inventory, write, data } = example;
    data.rules.push(base.rules.find(r => r.id === 'dashboard.core-independent'));
    write('architecture.json', data);
    for (const path of [loader, 'exchange/dashboard/vite.config.ts', 'exchange/dashboard/vite-plugins/assembly.ts',
        'exchange/dashboard/vite-plugins/assembly-shared.mjs', 'exchange/dashboard/vite-plugins/pluginBuild.mjs']) {
        write(path, dashboardSource(path));
    }
    inventory.plugins.push('extension/browser');
    write('extension/browser/package.json', { kiaoPlugin: { id: 'external', description: 'Dropped plugin' } });
    write('extension/browser/index.tsx', 'export const plugin = {};');
    write('exchange/dashboard/src/core/extensibility/FileBasedPlugin.ts', 'export interface DashboardPlugin {}');
    return example;
}

test('Vite source and bundle loads resolve the host assembly without hiding imports in the loader', t => {
    const { scan, write } = assemblyFixture(t);
    const { report } = scan();
    assert.equal(report.status, 'conformant');
    const { virtual, dynamic, entries } = report.assemblyImports;
    assert.equal(virtual.specifier, 'virtual:kiao-plugin-assembly');
    assert.ok(virtual.line > 0 && dynamic.line > virtual.line);
    assert.equal(entries[0].source, '/src/plugins/activity-log/index.tsx');
    assert.deepEqual(entries.at(-1), { id: 'external', entry: 'extension/browser/index.tsx',
        source: '/@fs/extension/browser/index.tsx', bundle: '/probe/plugins/external/index.js' });
    assert.ok(report.assembly.some(a => a.from === 'dashboard' && a.to === 'plugin.external'));
    assert.ok(!report.imports.some(a => a.from === 'dashboard.core' && a.to.startsWith('plugin.')));
    const markdown = plan(JSON.parse(JSON.stringify(report)));
    for (const value of [virtual.specifier, loader + ':' + dynamic.line, entries[0].source, entries.at(-1).bundle])
        assert.ok(markdown.includes(value), value);

    write(loader, dashboardSource(loader).replace('return import(', 'if (false) import(unknown); return import(') +
        "\nimport type { Other } from 'virtual:unknown';\nconst direct = () => import('../../../plugins/text-edit');");
    const changed = scan().report;
    assert.equal(changed.status, 'forbidden');
    assert.equal(changed.violations[0].to, 'plugin.text-edit');
    assert.ok(changed.coverage.gaps.some(g => g.kind === 'computed-import' && g.line === dynamic.line));
    assert.ok(changed.coverage.gaps.some(g => g.kind === 'unresolved' && g.detail === 'virtual:unknown'));
});

test('an incompatible generated source or bundle URL leaves the assembly unresolved', t => {
    const { write, scan } = assemblyFixture(t);
    for (const [file, match, change] of [
        ['exchange/dashboard/vite-plugins/assembly.ts', '/src/plugins/', '/src/missing/'],
        ['exchange/dashboard/vite-plugins/pluginBuild.mjs', "entryFileNames: 'index.js'", "entryFileNames: 'other.js'"],
        [loader, 'ids.filter(id => known.has(id))', 'ids'],
    ]) {
        const text = dashboardSource(file);
        write(file, text.replace(match, change));
        const { report } = scan();
        assert.equal(report.status, 'incomplete', file);
        assert.equal(report.assemblyImports, undefined);
        assert.ok(report.coverage.gaps.some(g => g.blocking && g.kind === 'probe-failed'));
        assert.ok(report.coverage.gaps.some(g => g.kind === 'computed-import'));
        write(file, text);
    }
});
