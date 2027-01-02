const { join, relative } = require('node:path');
const { runGo } = require('./imports.cjs');

function goSamples(report, owner, packages) {
    const element = report.elements.find(e => e.id === owner);
    if (!element) return [];
    const folder = join(__dirname, '../..', relative(report.base, element.root));
    let output;
    try {
        output = runGo(['test', '-json', '-count=1', '-run', '^TestArchitectureEndpoints$',
            ...packages.map(pkg => './' + pkg)], folder);
    } catch (error) {
        output = error.stdout || '';
        report.coverage.gaps.push({ kind: 'probe-failed', file: element.root,
            detail: (error.stderr || output || error.message).slice(-1000) });
    }
    // A failed test can log a request before failing. Only use captures from passing tests.
    const events = output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    const passed = new Set(events.filter(e => e.Action === 'pass' && e.Test === 'TestArchitectureEndpoints').map(e => e.Package));
    const samples = [];
    for (const event of events) {
        if (!passed.has(event.Package) || event.Test?.split('/')[0] !== 'TestArchitectureEndpoints') continue;
        const pkg = packages.find(name => event.Package.endsWith('/' + name));
        const match = event.Output?.trim().match(/^architecture_test\.go:(\d+): C020 (\S+) (\S+) (\w+ \/\S*)(?: (\w+ \/\S*))?$/);
        if (!pkg || !match || !URL.canParse(match[3])) continue;
        const [, line, probe, origin, route, incoming] = match;
        samples.push({ file: join(element.root, pkg, 'architecture_test.go'), line: Number(line),
            probe, from: owner, to: new URL(origin).host, origin, route, incoming });
    }
    return samples;
}

function exerciseClient(report) {
    if (!report.runtime.some(c => c.probe)) return [];
    return [
        ...(report.requests || []),
        ...goSamples(report, 'worker.runner', ['boards', 'http']),
        ...goSamples(report, 'hybridflow-store', ['adapters/httpapi']),
    ];
}

const forwards = new Map([['browser.boards', 'boards-proxy'], ['browser.agents', 'agents-proxy']]);
const located = item => item?.file && item.line > 0;

function checkProbe(report, expected, samples, routes, destination, result) {
    const evidence = [];
    function capture(probe) {
        const matches = samples.filter(s => s.probe === probe);
        const [sample] = matches;
        if (matches.length === 1 && located(sample) && sample.origin && sample.route &&
            (sample.via || []).every(located)) return sample;
        report.coverage.gaps.push({ kind: 'missing-probe', file: probe, detail: expected.id });
        result('unverified', 'Expected one located request for ' + probe + ', found ' + matches.length, evidence);
    }
    const request = capture(expected.probe);
    if (!request) return;
    const { via = [], ...first } = request;
    evidence.push(first, ...via);
    const observed = { from: first.from, browser: first.browser };
    const errors = [];
    if (first.from !== expected.from) errors.push('Unexpected caller');
    if (expected.probe.startsWith('browser.') &&
        (!first.browser || first.origin !== 'http://worker' || first.to !== 'worker' || !via.some(v => v.prefix)))
        errors.push('Expected Vite to route the browser request to worker');

    let last = first;
    const forward = forwards.get(expected.probe);
    if (forward) {
        last = capture(forward);
        if (!last) return;
        evidence.push(last);
        observed.worker = first.origin + ' ' + first.route;
        if (last.from !== 'worker.runner' || first.route !== last.incoming)
            errors.push('Worker proxy expects ' + last.incoming);
        if (forward === 'boards-proxy') {
            const runner = capture('heartbeat');
            if (!runner) return;
            evidence.push(runner);
            if (last.origin !== runner.origin) errors.push('Board store differs from runner destination');
        }
    }
    Object.assign(observed, { to: last.to, route: last.route, origin: last.origin });
    if (last.to !== destination || last.origin !== 'http://' + destination)
        errors.push('Unexpected destination');
    if (last.route !== expected.route.replace('{id}', 'sample')) errors.push('Unexpected method or path');
    const route = routes.find(r => r.route === expected.route && located(r));
    if (route) {
        evidence.push(route);
        observed.provider = route.owner;
    } else errors.push('Missing provider route');
    result(errors.length ? 'forbidden' : 'verified', errors.join(', ') || 'Captured request and registered route', evidence, observed);
}

function checkCalls(report, samples) {
    const parents = new Map(report.elements.map(e => [e.id, e.parent || e.id]));
    const calls = [];
    for (const expected of report.runtime) {
        const { actions, ...declaration } = expected;
        const routes = report.routes.filter(r => r.owner === expected.to || parents.get(r.owner) === expected.to);
        const result = (status, detail, evidence = [], observed = undefined) =>
            calls.push({ ...declaration, status, detail, evidence, observed });
        if (expected.probe) {
            checkProbe(report, expected, samples, routes, parents.get(expected.to), result);
        } else if (expected.manifest) {
            if (!Array.isArray(actions) || !actions.length) {
                result('unverified', 'Empty action manifest');
                report.coverage.gaps.push({ kind: 'empty', file: expected.manifest, detail: expected.id });
                continue;
            }
            for (const [index, action] of actions.entries()) {
                const evidence = [{ file: expected.manifest, pointer: '/actions/' + index + '/provider' }];
                const url = URL.canParse(action?.provider) ? new URL(action.provider) : null;
                const suffix = '/' + action?.id;
                const mount = url && routes.find(r => r.route === 'USE ' + url.pathname.slice(0, -suffix.length));
                const handler = routes.find(r => r.route === 'POST ' + suffix);
                const ok = url && action.id && url.origin === expected.origin && url.pathname.endsWith(suffix) && mount && handler;
                if (mount) evidence.push(mount);
                if (handler) evidence.push(handler);
                result(ok ? 'verified' : 'forbidden', (action?.id || 'Missing action ID') + (ok ? ' matches the configured POST handler' : ' lacks a matching provider, mount or handler'),
                    evidence, { route: url ? 'POST ' + url.pathname : 'Invalid URL', origin: url?.origin });
            }
        } else result('unverified', 'No contract probe');
    }
    return calls;
}

module.exports = { exerciseClient, checkCalls };
