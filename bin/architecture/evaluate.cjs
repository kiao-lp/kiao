const { classify } = require('./model.cjs');
const { checkCalls } = require('./runtime.cjs');

function scores(elements, units, imports) {
    const parents = new Map(elements.map(e => [e.id, e.parent || e.id]));
    const directed = new Map();
    for (const arc of imports) {
        if (arc.source !== arc.target) directed.set(arc.source + '\0' + arc.target, arc);
    }
    return Object.fromEntries(elements.map(e => {
        const inside = id => id === e.id || parents.get(id) === e.id;
        // A top-level library and its consuming containers must see each other at the same scale.
        const neighbour = id => e.parent ? id : parents.get(id);
        const n = units.filter(u => inside(u.owner)).length;
        const pairs = new Set(), consumers = new Set(), dependencies = new Set();
        let internal = 0, outgoing = 0, incoming = 0;
        for (const { source, target, from, to } of directed.values()) {
            if (inside(from) && inside(to)) {
                internal++;
                pairs.add([source, target].sort().join('\0'));
            } else if (inside(from)) {
                outgoing++;
                dependencies.add(neighbour(to));
            } else if (inside(to)) {
                incoming++;
                consumers.add(neighbour(from));
            }
        }
        const possible = n * (n - 1) / 2;
        const total = internal + outgoing;
        return [e.id, {
            units: n, pairs: pairs.size, possible, cohesion: possible ? pairs.size / possible : null,
            internal, outgoing, incoming, total, coupling: total ? outgoing / total : null,
            consumers: [...consumers].sort(), dependencies: [...dependencies].sort(),
            neighbours: new Set([...consumers, ...dependencies]).size,
        }];
    }));
}

function evaluate(snapshot, graph, samples) {
    const { routes, requests, base, ...report } = snapshot;
    const byId = new Map(report.elements.map(e => [e.id, e]));
    const model = { ...report, byId };
    // A missing import has no observation. Preserve its policy for the matrix
    // without making readers implement selectors or precedence a second time.
    report.boundaries = [];
    for (const from of byId.keys()) {
        for (const to of byId.keys()) {
            if (from === to) continue;
            const decision = classify(model, from, to);
            if (decision.rule) report.boundaries.push({ from, to, ...decision });
        }
    }
    const graphHas = (from, to) => graph.dependencies[from]?.some(d => d.target === to);
    const gaps = report.coverage.gaps;
    const projects = Object.values(graph.nodes);
    report.build = projects.flatMap(({ name, data }) => Object.entries(data.targets || {}).flatMap(([target, config]) =>
        target === 'nx-release-publish' ? [] : (config.dependsOn || []).map(prerequisite => ({
            task: name + ':' + target,
            prerequisite: typeof prerequisite === 'string' && Object.hasOwn(data.targets, prerequisite)
                ? name + ':' + prerequisite : prerequisite,
        })))).sort((a, b) => a.task.localeCompare(b.task));
    report.assembly = [];
    for (const e of report.elements) {
        if (e.root && !graph.nodes[e.id]) gaps.push({ kind: 'no-project', file: e.root, detail: e.id });
        if (e.kind === 'plugin') {
            report.assembly.push({ from: e.parent, to: e.id });
            if (!graphHas(e.parent, e.id)) gaps.push({ kind: 'missing-edge', file: e.root, detail: e.parent + ' → ' + e.id });
        }
    }
    const edges = new Map();
    report.violations = [];
    for (const arc of report.imports) {
        if (arc.from === arc.to) continue;
        const key = arc.from + '>' + arc.to + ':' + arc.type;
        if (!edges.has(key)) {
            const { from, to, type } = arc;
            const decision = classify(model, from, to);
            const evidence = { file: arc.file, line: arc.line, specifier: arc.specifier };
            edges.set(key, { from, to, type, ...decision, evidence, occurrences: 0 });
            if (!graphHas(from, to)) gaps.push({ kind: 'missing-edge', ...evidence, detail: from + ' → ' + to });
        }
        const relation = edges.get(key);
        relation.occurrences++;
        if (relation.status === 'forbidden') report.violations.push({ kind: 'import', rule: relation.rule, ...arc });
    }
    report.relations = [...edges.values()];
    report.runtime = checkCalls(snapshot, samples);
    for (const call of report.runtime) {
        if (call.status !== 'forbidden') continue;
        const { file, line, pointer } = call.evidence[0];
        report.violations.push({ kind: 'runtime', rule: call.id, from: call.from, to: call.to, file, line, pointer,
            detail: [call.when, call.detail, call.origin && 'Expected ' + call.origin, call.observed?.browser,
                call.observed?.worker, call.observed?.origin || call.observed?.to, call.observed?.route].filter(Boolean).join(' · ') });
    }
    report.scores = scores(report.elements, report.units, report.imports);
    const reviews = report.relations.filter(r => r.status === 'review').length;
    const unverified = report.runtime.filter(c => c.status === 'unverified').length;
    const partial = gaps.length || reviews || unverified || report.coverage.partial.length;
    report.coverage.status = partial ? 'partial' : 'complete';
    report.coverage.reviews = reviews;
    report.coverage.unverifiedCalls = unverified;
    for (const gap of gaps) gap.blocking = !['unresolved', 'computed-import', 'no-package'].includes(gap.kind);
    report.status = report.violations.length ? 'forbidden' : gaps.some(g => g.blocking) ? 'incomplete' : partial ? 'partial' : 'conformant';
    return report;
}

module.exports = { evaluate, scores };
