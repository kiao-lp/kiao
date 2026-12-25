const { createConformanceRule } = require('@nx/conformance');
const { check } = require('./index.cjs');

module.exports = createConformanceRule({
    name: 'C-020 coverage', category: 'reliability',
    description: 'Keep unverified relations distinct from checked boundaries.',
    async implementation({ projectGraph }) {
        const { coverage } = check(projectGraph);
        const violations = coverage.status === 'complete' ? [] : [{
            workspaceViolation: true,
            message: 'Partial coverage · ' + coverage.gaps.length + ' gaps · ' + coverage.reviews +
                ' relations to review · ' + coverage.unverifiedCalls + ' unverified runtime contracts. See plan.md.',
        }];
        return { severity: 'medium', details: { violations } };
    },
});
