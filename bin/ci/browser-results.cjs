// The next stack replaces the Playwright JSON. Keep only identities and final
// outcomes, using the same Chromium inventory as the instrumented run.
const { readFileSync } = require('node:fs');
const { scenarios, browserOutcome } = require('../architecture/coverage/playwright.cjs');

const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const cases = [...scenarios(report).values()].map(({ name, test }) => ({ name, outcome: browserOutcome(test) }));
const { expected, skipped, unexpected, flaky } = report.stats;
console.log(JSON.stringify({ expected, skipped, unexpected, flaky, cases, errors: report.errors.length }));
