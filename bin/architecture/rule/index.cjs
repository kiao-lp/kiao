const { createConformanceRule } = require('@nx/conformance');
const { snapshot } = require('../nx-plugin.cjs');
const { evaluate } = require('../evaluate.cjs');
const { exerciseClient } = require('../runtime.cjs');
const { location } = require('../plan.cjs');
const { output, publish } = require('../publish.cjs');

let result;
function check(projectGraph) {
    if (result) return result;
    const input = snapshot();
    const report = evaluate(input, projectGraph, exerciseClient(input));
    const dir = output();
    publish(dir, report);
    console.log('C-020 · ' + report.status + ' · ' + report.elements.length + ' elements · ' + dir + '/report.json');
    result = report;
    return result;
}

module.exports = createConformanceRule({
    name: 'C-020 boundaries', category: 'maintainability',
    description: 'Check observed imports and configured runtime contracts.',
    async implementation({ projectGraph }) {
        const report = check(projectGraph);
        const violations = report.violations.map(v => ({
            sourceProject: v.from, file: v.file,
            message: [v.rule, v.from + ' → ' + v.to, location(v), v.type, v.specifier || v.detail].filter(Boolean).join(' · '),
        }));
        for (const gap of report.coverage.gaps.filter(g => g.blocking)) {
            violations.push({ workspaceViolation: true, message: ['C-020 coverage', gap.kind, location(gap), gap.detail].join(' · ') });
        }
        return { severity: 'high', details: { violations } };
    },
});
module.exports.check = check;
