// Keep the terminal and job summaries short. The HTML report retains every attempt.
import { readFileSync } from 'node:fs';
import { excerpt, firstFailure } from './first-failure.mjs';

const MAX_FAILURES_SHOWN = 15;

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
    const { attempts, location, message } = firstFailure(test);
    const label = test.status === 'flaky' ? 'FLAKY' : 'FAILED';
    console.log(`\n${label} ${spec.file}:${spec.line} > ${spec.title}  [${attempts.join(' → ')}]`);
    if (location) console.log(`    ${location}`);
    if (message) console.log(message.split('\n').map(line => `    ${line}`).join('\n'));
}

if (problems.length > MAX_FAILURES_SHOWN) {
    console.log(`\n[e2e] ...and ${problems.length - MAX_FAILURES_SHOWN} more cases — see the HTML report.`);
}
