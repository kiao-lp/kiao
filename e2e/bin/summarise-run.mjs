// Keep the terminal and job summaries short. The HTML report retains every attempt.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

const MAX_FAILURES_SHOWN = 15;
const MAX_ERROR_LINES = 12;
const excerpt = text => stripVTControlCharacters(text).trim().split('\n')
    .slice(0, MAX_ERROR_LINES).map(line => line.slice(0, 300)).join('\n');

const report = JSON.parse(readFileSync(process.argv[2], 'utf-8'));

/** Every spec in the report, whatever the nesting of file -> describe -> describe. */
function* specs(suite, file = suite.file) {
    for (const spec of suite.specs ?? []) yield { ...spec, file: spec.file ?? file };
    for (const child of suite.suites ?? []) yield* specs(child, child.file ?? file);
}

const all = [...(report.suites ?? [])].flatMap(suite => [...specs(suite)]);
const problems = [];
for (const spec of all) {
    for (const test of spec.tests ?? []) {
        if (test.status === 'flaky' || test.status === 'unexpected' ||
            test.results?.some(result => result.status === 'interrupted')) {
            problems.push({ spec, test });
        }
    }
}

const stats = report.stats ?? {};
const counts = [
    `${stats.expected ?? all.filter(s => s.ok).length} passed`,
    `${stats.unexpected ?? all.filter(s => !s.ok).length} failed`,
    stats.flaky ? `${stats.flaky} flaky` : null,
    `${stats.skipped ?? 0} skipped`,
].filter(Boolean).join(', ');

const seconds = stats.duration ? ` in ${Math.round(stats.duration / 1000)}s` : '';
console.log(`[e2e] ${counts}${seconds} — ${all.length} specs reported`);

/* Errors Playwright raises outside any test: a web server that never came up, a config that would
 * not load. They are why a run can report zero failures and still have tested nothing. */
for (const error of report.errors ?? []) {
    const message = excerpt(error.message ?? String(error));
    console.log(`\n[e2e] run-level error:\n${message}`);
}

for (const { spec, test } of problems.slice(0, MAX_FAILURES_SHOWN)) {
    const results = test.results ?? [];
    const first = results.find(result => result.status !== 'skipped' && result.status !== test.expectedStatus);
    const attempts = results.map(result => result.status).join(' → ');
    const label = test.status === 'flaky' ? 'FLAKY' : 'FAILED';
    console.log(`\n${label} ${spec.file}:${spec.line} > ${spec.title}  [${attempts}]`);
    // A timeout and the locator that timed out can be separate errors on the same attempt.
    const location = first?.errors?.find(error => error.location)?.location ?? first?.errorLocation;
    if (location) console.log(`    ${basename(location.file)}:${location.line}:${location.column}`);
    const messages = first?.errors?.map(error => error.message).filter(Boolean).join('\n');
    const message = excerpt(messages || first?.error?.message || '');
    if (message) console.log(message.split('\n').map(line => `    ${line}`).join('\n'));
}

if (problems.length > MAX_FAILURES_SHOWN) {
    console.log(`\n[e2e] ...and ${problems.length - MAX_FAILURES_SHOWN} more cases — see the HTML report.`);
}
