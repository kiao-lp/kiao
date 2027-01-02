const { execFileSync } = require('node:child_process');
const { counters } = require('./profiles.cjs');
const { labels, sum, ratio, partialSuite, captureSummary } = require('./report.cjs');

function changedLines(root, base, files) {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const revision = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}').trim();
    const diff = ['diff', '--relative', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];
    const tracked = new Set(git(...diff, '--name-only', '-z', revision, '--', '.').split('\0'));
    const added = new Set(git('ls-files', '--others', '--exclude-standard', '-z', '--', '.').split('\0'));
    const changes = new Map();
    for (const { file } of files) {
        if (added.has(file)) changes.set(file, [[1, Infinity]]);
        if (!tracked.has(file)) continue;
        const patch = git(...diff, '--unified=0', revision, '--', ':(literal)' + file);
        const ranges = [];
        for (const match of patch.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
            const count = +(match[2] ?? 1);
            if (count) ranges.push([+match[1], +match[1] + count - 1]);
        }
        if (ranges.length) changes.set(file, ranges);
    }
    return { revision, changes };
}

function selection(model, files, options) {
    const { component, file } = options;
    if (component) {
        if (!model.elements.some(e => e.id === component)) throw new Error('Unknown component: ' + component);
        const owners = new Set(model.elements.filter(e => e.id === component || e.parent === component).map(e => e.id));
        files = files.filter(f => owners.has(f.owner));
    }
    if (file) {
        const name = file.replace(/^\.\//, '');
        const exact = files.find(f => f.file === name);
        files = exact ? [exact] : files.filter(f => f.file.endsWith('/' + name));
        if (files.length !== 1) throw new Error((files.length ? 'Ambiguous' : 'Unknown') + ' production file: ' + name);
    }
    return files;
}

function savedSelection(data, scope, inputs) {
    if (data.inputs !== inputs) throw new Error('Coverage inputs changed. Run npm run coverage again.');
    const paths = new Map(scope.map(f => [f.file, f.suites]));
    const expected = new Set(scope.flatMap(f => f.suites));
    const files = data.files.filter(f => paths.has(f.file));
    const suites = data.suites.filter(s => expected.has(s.id));
    if (suites.length !== expected.size || files.length !== paths.size ||
        new Set(suites.map(s => s.id)).size !== suites.length || new Set(files.map(f => f.file)).size !== files.length ||
        files.some(f => JSON.stringify(f.suites) !== JSON.stringify(paths.get(f.file)))) {
        throw new Error('Incompatible coverage scope. Run npm run coverage again.');
    }
    return { files, suites };
}

function changedFile(file, ranges) {
    if (!file.detail) return file;
    const detail = {};
    for (const [key, points] of Object.entries(file.detail)) {
        // Go reports whole basic blocks. A JS statement can enclose a function body,
        // so use its start, as Istanbul does for line coverage.
        detail[key] = points.filter(p => ranges.some(([start, end]) =>
            p.line <= end && (file.language === 'go' ? p.end ?? p.line : p.line) >= start));
    }
    return { ...file, counts: counters(file.language, detail), detail };
}

function missed(point) {
    return point.weight !== 0 && (point.percent === undefined ? !point.hit : point.percent < 100);
}

function query(data, options) {
    const { overall, ...selection } = data;
    const result = { ...selection, totals: overall ?? sum(data.files) };
    if (options.uncovered) result.files = data.files.flatMap(file => {
        if (!file.detail) return [file];
        const detail = Object.fromEntries(Object.entries(file.detail).map(([key, points]) => [key, points.filter(missed)]));
        return file.gap || Object.values(detail).some(points => points.length) ? [{ ...file, detail }] : [];
    });
    return result;
}

function print(result, options) {
    if (options.json) {
        process.stdout.write(JSON.stringify(result) + '\n');
        return;
    }
    console.log('Test coverage · ' + result.status + ' · ' + result.date);
    if (result.base) console.log('Changed production code against ' + result.base);
    for (const suite of result.suites) {
        console.log(suite.id + ' · ' + (suite.failed ? 'failed' : partialSuite(suite) ? 'partial' : 'passed') +
            ' · ' + (suite.available === undefined ? '' : suite.passed + '/' + suite.available + ' passed · ') +
            suite.skipped + ' skipped');
        for (const item of suite.prerequisites ?? []) {
            console.log('  ' + [item.name, item.image || item.version, item.missing || 'ready'].filter(Boolean).join(' · '));
        }
        for (const [reason, group] of Object.entries(Object.groupBy(suite.omissions ?? [], item => item.reason)))
            console.log('  ' + group.length + ' skipped · ' + reason);
        for (const name of suite.failures ?? []) console.log('  Failed · ' + name);
        for (const name of suite.failedPackages ?? []) console.log('  Failed package · ' + name);
        for (const { file, message } of suite.failedFiles ?? []) console.log('  Failed file · ' + file + ' · ' + message);
        for (const name of suite.interrupted ?? []) console.log('  Interrupted · ' + name);
        for (const name of suite.flaky ?? []) console.log('  Passed on retry · ' + name);
        for (const gap of suite.gaps ?? []) console.log('  Instrumentation · ' + gap);
        if (suite.browserInputs) console.log('  Imported · ' + suite.date + ' · ' + suite.notSelected.length + ' outside selection');
        if (suite.captures) console.log('  ' + captureSummary(suite.captures));
    }
    if (result.browserSpecs && !result.suites.some(s => s.browserInputs))
        console.log('Playwright · separate run · ' + result.browserSpecs + ' spec files · use --playwright PATH to include results');
    for (const [key, value] of Object.entries(result.totals)) console.log(labels[key] + ' · ' + ratio(value));
    if (options.component || options.file || options.diff || options.uncovered) {
        for (const file of result.files) {
            const counts = Object.entries(file.counts || {}).map(([key, value]) => labels[key] + ' ' + ratio(value));
            console.log([file.file, file.status, file.reason || counts.join(' · '), file.gap,
                file.contributors?.join(', ')].filter(Boolean).join(' · '));
            if (file.detail && (options.file || options.uncovered || options.diff)) {
                for (const [kind, points] of Object.entries(file.detail)) {
                    for (const p of points) {
                        if (!options.file && !missed(p)) continue;
                        console.log('  ' + p.line + (p.column ? ':' + p.column : '') + (p.end > p.line ? '–' + p.end : '') +
                            ' ' + (p.name || (p.type ? p.type + ' arm ' + p.arm + (p.branch ? ' at ' + p.branch : '') : kind)) + ' · ' +
                            (p.percent === undefined ? (p.hit ? 'covered' : 'uncovered') : p.percent + '%'));
                    }
                }
            }
        }
    }
    if (!result.files.length) console.log(Object.values(result.totals).some(count => count.total)
        ? 'No uncovered items in this selection.' : 'No matching production code.');
}

module.exports = { changedLines, changedFile, selection, savedSelection, query, print };
