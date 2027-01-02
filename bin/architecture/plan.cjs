const { readFileSync, writeFileSync } = require('node:fs');
const { labels, ratio, partialSuite, captureSummary } = require('./coverage/report.cjs');

const percent = value => value === null ? '—' : (100 * value).toFixed(2) + '%';
const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
const location = evidence => evidence.file + (evidence.line ? ':' + evidence.line : evidence.pointer || '');

function runtimeMap(report) {
    const elements = new Map(report.elements.map(e => [e.id, e]));
    const node = id => {
        const owner = elements.get(id)?.parent || id;
        return 'n' + report.elements.findIndex(e => e.id === owner) + '["' + owner + '"]';
    };
    const links = new Set(report.runtime.map(call => {
        const arrow = { verified: '-->', unverified: '-.->', forbidden: '==>' }[call.status];
        return '    ' + node(call.from) + ' ' + arrow + '|' + call.id + '| ' + node(call.to);
    }));
    if (!links.size) return [];
    return ['', '## Runtime overview', '',
        'Solid arrows mark checked contracts, dotted arrows mark unverified expectations and thick arrows mark mismatches.',
        '', '```mermaid', 'flowchart LR', ...links, '```'];
}

function plan(report) {
    const { revision, coverage } = report;
    const lines = [
        '---', 'document:', '  status: DRAFT', '  role: DERIVED',
        '  provenance: Generated from report.json by bin/architecture/plan.cjs', '---', '',
        '# Dependency plan', '',
        '**' + report.status + '** · ' + report.violations.length + ' violations · ' +
        coverage.reviews + ' relations to review · ' + coverage.unverifiedCalls + ' unverified calls', '',
        'Git ' + (revision.git || 'unavailable') + ' · input SHA-256 ' + revision.inputs, '',
        ...Object.entries(revision.pins).map(([root, pin]) => '- ' + root + ' at ' + pin),
        '', '## Definitions', '', ...report.assemblies.map(a => '- ' + a.id + ' · ' + a.definition),
    ];
    function table(title, headings, rows) {
        lines.push('', '## ' + title, '');
        if (!rows.length) { lines.push('None.'); return; }
        const row = cells => '| ' + cells.map(cell).join(' | ') + ' |';
        lines.push(row(headings), row(headings.map(() => '---')), ...rows.map(row));
    }
    table('Violations', ['Rule', 'From', 'To', 'Proof'], report.violations.map(v =>
        [v.rule, v.from, v.to, location(v) + ' · ' + (v.detail || v.specifier)]));
    lines.push(...runtimeMap(report));
    table('Elements', ['ID', 'Kind', 'Container', 'Root', 'Responsibility'], report.elements.map(e =>
        [e.id, e.kind, e.parent, e.root, e.description]));
    table('Indicators', ['ID', 'Units', 'Cohesion', 'Pairs', 'Coupling', 'External / total', 'Incoming', 'Neighbours'],
        report.elements.map(({ id }) => {
            const s = report.scores[id];
            return [id, s.units, percent(s.cohesion), s.pairs + ' / ' + s.possible, percent(s.coupling),
                s.outgoing + ' / ' + s.total, s.incoming, s.neighbours];
        }));
    lines.push('', 'A dash means undefined. Both indicators describe observed production imports only. Neither blocks a build.',
        'Cohesion counts unique unordered internal pairs among all possible pairs. Coupling counts outgoing external arcs among all directed arcs originating inside.');
    const tests = report.testCoverage;
    if (tests) {
        lines.push('', '## Test coverage', '', '**' + tests.status + '** · ' + tests.date + ' · test inputs ' + tests.inputs,
            '', 'Counts include direct and child files once. A dash means no measurements or no executable items. ' +
            'Skipped tests and unmeasured files limit the results. The dependency verdict is independent.');
        table('Test suites', ['Root', 'Result', 'Reported', 'Passed', 'Skipped', 'Failed', 'Interrupted'], tests.suites.map(s =>
            [s.id, s.failed ? 'Failed' : partialSuite(s) ? 'Partial' : 'Passed', s.available ?? '—', s.passed ?? '—',
                s.skipped, s.failures?.length ?? '—', s.interrupted?.length ?? '—']));
        const browser = tests.suites.find(s => s.browserInputs);
        if (tests.browserSpecs) lines.push('', browser
            ? 'Playwright · imported ' + browser.date + ' · ' + browser.selected.length + ' selected · ' +
                browser.notSelected.length + ' outside selection · ' + browser.flaky.length + ' passed on retry.'
            : 'Playwright · ' + tests.browserSpecs + ' spec files · separate run. No browser results included.');
        if (browser?.captures) {
            const { empty, beforeClose } = browser.captures;
            lines.push('', captureSummary(browser.captures));
            if (empty.length || beforeClose.length) table('Page captures', ['Scenario', 'Retry', 'Observation'], [
                ...empty.map(row => [row.scenario, row.retry, row.reason]),
                ...beforeClose.map(row => [row.scenario, row.retry, row.scripts + ' scripts collected before close']),
            ]);
        }
        if (browser?.selected.length) table('Selected Playwright scenarios', ['Scenario'], browser.selected.map(name => [name]));
        const problems = tests.suites.flatMap(s => [
            ...(s.failures ?? []).map(name => [s.id, 'Failed', name]),
            ...(s.failedPackages ?? []).map(name => [s.id, 'Failed package', name]),
            ...(s.failedFiles ?? []).map(({ file, message }) => [s.id, 'Failed file', file + ' · ' + message]),
            ...(s.interrupted ?? []).map(name => [s.id, 'Interrupted', name]),
            ...(s.flaky ?? []).map(name => [s.id, 'Passed on retry', name]),
            ...(s.gaps ?? []).map(reason => [s.id, 'Instrumentation', reason]),
        ]);
        if (problems.length) table('Test execution details', ['Root', 'Result', 'Case or issue'], problems);
        if (browser?.firstFailures?.length) {
            lines.push('', '## Playwright · first failures');
            for (const { scenario, attempts, location, message } of browser.firstFailures) {
                const detail = [scenario + '  [' + attempts.join(' → ') + ']', location, message].filter(Boolean);
                // Keep locator output and source excerpts literal, including any Markdown fences.
                lines.push('', ...detail.join('\n').split(/\r\n?|\n/).map(line => ('    ' + line).trimEnd()));
            }
        }
        table('Test prerequisites and omissions', ['Root', 'Cases', 'Reason'], tests.suites.flatMap(s => [
            ...(s.prerequisites ?? []).filter(item => item.missing).map(item => [s.id, '—', item.name + ' · ' + item.missing]),
            ...Object.entries(Object.groupBy(s.omissions ?? [], entry => entry.reason))
                .map(([reason, group]) => [s.id, group.length, reason]),
        ]));
        const groups = Object.entries(tests.totals);
        if (tests.overall) groups.unshift(['All measured files', tests.overall]);
        table('Measured code', ['ID', ...Object.values(labels)], groups.map(([id, counts]) =>
            [id, ...Object.keys(labels).map(key => ratio(counts[key]))]));
        table('Unmeasured sources', ['Owner', 'Reason', 'Files'], Object.values(Object.groupBy(
            tests.files.filter(f => f.reason), f => f.owner + '\0' + f.reason,
        )).map(group => [group[0].owner, group[0].reason, group.length]));
        const incompatible = tests.files.filter(f => f.gap);
        if (incompatible.length) table('Incompatible profiles', ['File', 'Reason'], incompatible.map(f => [f.file, f.gap]));
    }
    table('Expected import boundaries', ['Rule', 'From', 'Within', 'Policy', 'Targets'], report.rules.map(r =>
        [r.id, r.from.join(', '), r.within || 'all', r.only ? 'only' : r.deny ? 'deny' : 'allow',
            (r.only || r.deny || r.allow).join(', ') || 'none']));
    table('Observed imports across elements', ['From', 'To', 'Type', 'Occurrences', 'Decision', 'Rule', 'First evidence'],
        report.relations.map(r => [r.from, r.to, r.type, r.occurrences, r.status, r.rule, location(r.evidence)]));
    table('Runtime contracts', ['Rule', 'From', 'Expected', 'Configuration', 'Result', 'Observed', 'Evidence'],
        report.runtime.map(c => {
            const o = c.observed;
            const endpoint = [o?.origin || o?.to, o?.route].filter(Boolean).join(' ');
            const path = [o?.browser, o?.worker, endpoint].filter(Boolean).join(' → ');
            return [c.id, c.from, [c.to, c.origin, c.route].filter(Boolean).join(' '), c.when, c.status,
                [path, o?.provider, c.detail].filter(Boolean).join(' · '), c.evidence.map(location).join(', ')];
        }));
    table('Build prerequisites', ['Task', 'Depends on'], report.build.map(b =>
        [b.task, typeof b.prerequisite === 'string' ? b.prerequisite : JSON.stringify(b.prerequisite)]));
    table('Local build inputs', ['Manifest', 'Consumer', 'Requires', 'Source'], report.prerequisites.map(p =>
        [p.kind, p.from, p.to, location(p)]));
    const assembly = report.assemblyImports;
    lines.push('', '## Dashboard assembly', '');
    if (assembly) {
        lines.push('`' + assembly.virtual.specifier + '` at ' + location(assembly.virtual) + ' resolves through ' +
            location(assembly.provider) + '. The import at ' + location(assembly.dynamic) + ' uses the output of ' +
            location(assembly.builder) + ' with base `' + assembly.base + '`.',
            '', 'These are host assembly dependencies. Source and bundle URLs describe the same plugin entry.');
        table('Plugin targets', ['ID', 'Inventoried entry', 'Serve', 'Build'], assembly.entries.map(e =>
            ['plugin.' + e.id, e.entry, e.source, e.bundle]));
    } else lines.push(report.assembly.map(e => e.to).join(', '));
    lines.push('', '## Dependency analysis coverage', '', coverage.status + ' · ' + coverage.inventoried + ' inventoried · ' +
        coverage.analyzed + ' analyzed · ' + coverage.excluded.length + ' excluded.', '',
        'Go ' + coverage.goTarget.GOVERSION + ' · ' + coverage.goTarget.GOOS + '/' + coverage.goTarget.GOARCH +
        ' · CGO_ENABLED=' + coverage.goTarget.CGO_ENABLED, '',
        ...coverage.partial.map(s => '- ' + s));
    table('Analysis gaps', ['Kind', 'Blocking', 'Source', 'Detail'], coverage.gaps.map(g =>
        [g.kind, g.blocking ? 'yes' : 'no', location(g), g.detail]));
    return lines.join('\n') + '\n';
}

if (require.main === module) {
    const [, , input, output] = process.argv;
    writeFileSync(output, plan(JSON.parse(readFileSync(input, 'utf8'))));
}
module.exports = { plan, location };
