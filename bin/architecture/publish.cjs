const { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { plan } = require('./plan.cjs');

const output = () => process.env.KIAO_ARCH_OUTPUT || 'dist/architecture';

// Only a published report clears this marker. A failed collection must not leave
// readers mistaking the last available report for the result of the latest run.
function begin(dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'evaluation-pending'), '');
}

function publish(dir, report) {
    mkdirSync(dir, { recursive: true });
    const current = join(dir, 'report.json');
    const history = join(dir, 'history');
    const previous = existsSync(current) && Math.trunc(statSync(current).mtimeMs);
    if (previous) {
        mkdirSync(history, { recursive: true });
        copyFileSync(current, join(history, `report-${previous}.json`));
    }

    // Replace whole documents so a reader following disk changes never sees half a graph.
    for (const [path, content] of [[join(dir, 'plan.md'), plan(report)], [current, JSON.stringify(report, null, 2) + '\n']]) {
        const temp = path + '.' + process.pid + '.tmp';
        try {
            writeFileSync(temp, content);
            renameSync(temp, path);
        } finally {
            rmSync(temp, { force: true });
        }
    }
    rmSync(join(dir, 'evaluation-pending'), { force: true });
    if (previous) {
        const saved = readdirSync(history).filter(name => /^report-\d{13}\.json$/.test(name)).sort();
        for (const name of saved.slice(0, -10)) rmSync(join(history, name), { force: true });
    }
}

if (require.main === module) begin(output());
module.exports = { begin, output, publish };
