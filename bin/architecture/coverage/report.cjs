const { counters, mergeProfiles } = require('./profiles.cjs');
const { consumers, piScripts, piSuite } = require('./references.cjs');
const { globSync } = require('node:fs');
const { join } = require('node:path');

const labels = {
    goStatements: 'Go statements', jsStatements: 'JS/TS statements', jsLines: 'JS/TS lines',
    jsFunctions: 'JS/TS functions', jsBranches: 'JS/TS branches',
};

const browserRunners = new Set(['exchange/dashboard', 'operation/worker', 'operation/agentic-resource-manager', 'operation/hybridflow-store']);

function inventory(model) {
    return model.units.flatMap(unit => unit.files.map(file => {
        const language = unit.kind === 'go-package' ? 'go' : 'script';
        if (piScripts.includes(file)) return { file, owner: unit.owner, language, suites: [piSuite] };
        let suite;
        if (language === 'go') suite = model.modules.find(m => file.startsWith(m.root + '/'))?.root;
        else if (file.startsWith('exchange/dashboard/src/')) suite = 'exchange/dashboard';
        else if (file.startsWith('reference/kiao-mcp/src/')) suite = 'reference/kiao-mcp';
        const callers = model.modules.filter(m => m.dependencies?.includes(suite)).map(m => m.root);
        const library = Object.keys(consumers).find(root => file.startsWith(root + '/src/'));
        return { file, owner: unit.owner, language, suite, suites: suite ? [suite, ...callers] : consumers[library] ?? [] };
    }));
}

function measuredFiles(files, results) {
    return files.map(entry => {
        const relevant = entry.suites.map(id => results.get(id));
        const sources = relevant.flatMap(result => {
            const detail = result?.files.get(entry.file);
            return detail ? [{ id: result.suite.id, detail }] : [];
        });
        const failed = relevant.some(result => result?.suite.failed);
        const partial = relevant.some(result => !result || result.suite.skipped);
        if (sources.length) {
            const merged = mergeProfiles(entry.language, sources);
            const detail = merged || sources[0].detail;
            const contributors = (merged ? sources : sources.slice(0, 1)).map(s => s.id);
            // Each Vitest project explicitly includes all of its library sources.
            // Go only emits blocks for packages linked into a test binary.
            const missing = entry.language === 'script' ? entry.suites.filter(id => !sources.some(s => s.id === id)) : [];
            const gap = !merged ? 'Incompatible source locations in ' + sources.map(s => s.id).join(', ') :
                missing.length ? 'Missing Vitest result from ' + missing.join(', ') : undefined;
            return { ...entry, contributors, counts: counters(entry.language, detail), detail,
                status: failed ? 'failed' : (partial || gap) ? 'partial' : 'complete', gap };
        }
        const reason = entry.reason || (!entry.suites.length ? 'No instrumented suite' :
            failed ? 'Suite failed' :
            entry.language === 'go' ? 'No Go coverage blocks' : 'Missing Vitest result');
        return { ...entry, status: 'unmeasured', reason };
    });
}

function sum(files) {
    const counts = {};
    for (const file of files) {
        for (const [key, count] of Object.entries(file.counts || {})) {
            const total = counts[key] ??= { covered: 0, total: 0 };
            total.covered += count.covered;
            total.total += count.total;
        }
    }
    return counts;
}

function partialSuite(s) {
    return !!(s.skipped || s.notSelected?.length || s.gaps?.length || s.flaky?.length);
}

function captureSummary({ total, empty, beforeClose, bytes, sourceBytes }) {
    return 'Pages · ' + total + ' captures · ' + empty.length + ' empty · ' + beforeClose.length +
        ' before close · ' + bytes + ' compressed bytes · ' + sourceBytes + ' source bytes';
}

function summarize(model, files, suites, date, inputs) {
    const totals = {};
    const summaries = files.map(({ detail, unmatched, ...file }) => file);
    for (const e of model.elements) {
        const inside = new Set(model.elements.filter(child => child.parent === e.id).map(child => child.id));
        inside.add(e.id);
        const group = summaries.filter(f => inside.has(f.owner));
        if (group.length) totals[e.id] = sum(group);
    }
    const failed = suites.some(s => s.failed) || files.some(f => f.reason === 'Missing Vitest result');
    const partial = suites.some(partialSuite) || files.some(f => f.status === 'partial' || f.gap ||
        f.reason && f.reason !== 'No Go coverage blocks');
    const browserSpecs = suites.some(s => browserRunners.has(s.id))
        ? globSync('**/*.spec.ts', { cwd: join(__dirname, '../../../e2e/tests') }).length : undefined;
    return { date, inputs, status: failed ? 'failed' : partial ? 'partial' : 'complete',
        suites, browserSpecs, overall: sum(summaries), totals, files: summaries };
}

function enrich(report, coverage) {
    report.testCoverage = coverage;
    for (const [id, counts] of Object.entries(coverage.totals)) {
        for (const [key, { covered, total }] of Object.entries(counts)) {
            report.scores[id][key] = total ? covered / total : null;
        }
    }
}

function ratio(count) {
    return count?.total ? (100 * count.covered / count.total).toFixed(2) + '% (' +
        count.covered + '/' + count.total + ')' : '—';
}

module.exports = { labels, inventory, measuredFiles, sum, summarize, enrich, ratio, partialSuite, captureSummary, browserRunners };
