import { describe, it, expect } from 'vitest';
import { comparableCoverage, matrix, readArchitecture, withMetrics, inScope } from './model';
import { sceneFor } from './scene';
import { pathsFor } from './sources';

const pair = { from: 'task', to: 'service' };
const config = {
    version: 1, id: 'demo',
    elements: [
        { id: 'app', root: 'app', description: 'App', kind: 'container' },
        { id: 'task', root: 'app/task', description: 'Task', kind: 'component', parent: 'app' },
        { id: 'service', root: 'service', description: 'Service', kind: 'container' },
    ],
    rules: [{ id: 'local', from: ['app'], only: [] }],
    runtime: [{ ...pair, id: 'api', when: 'Active' }],
};
const proof = { file: 'app/task/example.ts', line: 2 };
const report = {
    ...config, status: 'partial', revision: { git: null, inputs: 'snapshot' },
    boundaries: [{ ...pair, status: 'forbidden', rule: 'local' }],
    relations: [], assembly: [], build: [], prerequisites: [],
    runtime: [
        { ...config.runtime[0], status: 'verified', evidence: [proof] },
        { ...config.runtime[0], id: 'other', status: 'unverified', evidence: [] },
    ],
    scores: { task: { units: 1, coupling: 0, cohesion: null, neighbours: 0, dependencies: [] } },
    coverage: { gaps: [], partial: [], excluded: [], inventoried: 2, analyzed: 2 },
    violations: [],
};

describe('architecture snapshots', () => {
    it('keeps the declared model free of results', () => {
        const model = readArchitecture(config, true);
        expect(model.status).toBeUndefined();
        expect(model.scores.size).toBe(0);
        expect(model.runtime[0].status).toBeUndefined();
        expect(() => readArchitecture(config)).toThrow();
    });

    it('separates import policy from verified and unverified contracts on the same pair', () => {
        const model = readArchitecture(report);
        const cell = matrix(model).get('task')!.get('service')!;
        expect(cell.imports).toEqual([]);
        expect(cell.policy?.status).toBe('forbidden');
        expect(cell.calls.map(c => c.status)).toEqual(['verified', 'unverified']);
        expect(model.violations).toEqual([]);
        expect(model.scores.get('task')).toEqual({ units: 1, coupling: 0, cohesion: null, neighbours: 0 });
    });

    it('keeps old reports and multiple import kinds readable without inferring unobserved permissions', () => {
        const legacy = readArchitecture({
            ...report, boundaries: undefined,
            relations: ['dynamic', 'static'].map(type => ({ ...pair, status: 'review', type, occurrences: 2, evidence: proof })),
        });
        const cell = matrix(legacy).get('task')!.get('service')!;
        expect(cell.policy?.status).toBe('review');
        expect(cell.imports).toHaveLength(2);
        expect(sceneFor(legacy, 'imports').scene.relations[0]).toMatchObject({ label: '4', lineStyle: 'dashed' });
    });

    it('groups the overview, highlights uncertainty and restores component owners on focus', () => {
        const model = readArchitecture(report);
        const overview = sceneFor(model, 'runtime');
        expect([...overview.ids.keys()]).toEqual(['app', 'service']);
        expect(overview.scene.relations).toMatchObject([{ lineStyle: 'dashed', label: '2' }]);
        expect([...sceneFor(model, 'runtime', 'app').ids.keys()]).toEqual(['task', 'service']);
        expect(inScope(model, 'app')(proof)).toBe(true);
        expect(inScope(model, 'task')(proof)).toBe(true);
        expect(inScope(model, 'service')(proof)).toBe(false);
        expect(inScope(model, 'task')({ file: 'app/task2/other.ts' })).toBe(false);
    });

    it('accepts extra measures only for matching inputs and never replaces a built-in score', () => {
        const model = readArchitecture(report);
        const extra = { inputs: 'snapshot', scores: { task: { complexity: 3 } } };
        expect(withMetrics(model, extra).scores.get('task')?.complexity).toBe(3);
        expect(model.scores.get('task')?.complexity).toBeUndefined();
        expect(() => withMetrics(model, { ...extra, inputs: 'different' })).toThrow();
        expect(() => withMetrics(model, { ...extra, scores: { app: { units: 2 } } })).toThrow();
        expect(() => withMetrics(model, { ...extra, scores: { unknown: { complexity: 3 } } })).toThrow();
    });

    it('retains test counters with their snapshot and rejects invalid counters or file owners', () => {
        const counts = { goStatements: { covered: 0, total: 4 } };
        const testCoverage = {
            date: '2026-12-20T10:30:00Z', status: 'partial', inputs: 'tests', overall: counts, totals: { task: counts },
            suites: [{ id: 'app', failed: false, skipped: 1 }],
            files: [{ owner: 'task', file: 'app/task/code.go', counts }],
        };
        const raw = { ...report, status: 'conformant', testCoverage };
        const snapshot = readArchitecture(raw);
        expect(snapshot.status).toBe('conformant');
        expect(snapshot.testCoverage).toEqual(testCoverage);
        expect(readArchitecture(report).testCoverage).toBeUndefined();
        for (const patch of [{ totals: { task: { goStatements: { covered: 5, total: 4 } } } }, { overall: { jsLines: false } },
            { files: [{ file: 'x', owner: 'unknown', reason: 'No tests' }] }, { status: 'conformant' }]) {
            expect(() => readArchitecture({ ...raw, testCoverage: { ...testCoverage, ...patch } })).toThrow();
        }
    });

    it('checks which tests and counters were available before comparing two snapshots', () => {
        const counts = { goStatements: { covered: 0, total: 4 } };
        const suite = { id: 'app', failed: false, available: 4, passed: 3, skipped: 1,
            omissions: [{ name: 'database', reason: 'Docker unavailable' }] };
        const file = { owner: 'task', file: 'app/task/code.go', counts, suites: ['app'], contributors: ['app'] };
        const read = (patch = {}) => readArchitecture({ ...report, testCoverage: {
            date: '2026-12-20T10:30:00Z', status: 'partial', inputs: 'tests', totals: { task: counts },
            suites: [suite], files: [file], ...patch,
        } }).testCoverage!;
        const original = read();
        expect(comparableCoverage(original, read({ files: [{ ...file, counts: { goStatements: { covered: 2, total: 4 } } }] }))).toBe(true);
        for (const change of [
            { inputs: 'other' }, { status: 'failed' },
            { suites: [{ ...suite, omissions: [{ name: 'container', reason: 'Missing image' }] }] },
            { files: [{ ...file, contributors: ['worker'] }] },
            { files: [{ ...file, counts: { goStatements: { covered: 0, total: 5 } } }] },
        ]) expect(comparableCoverage(original, read(change))).toBe(false);
        expect(() => read({ files: [{ ...file, contributors: [null] }] })).toThrow();
        expect(() => read({ suites: [{ ...suite, passed: 4 }] })).toThrow();
        const browser = { ...suite, browserInputs: 'browser', selected: ['EPUB'], notSelected: ['PDF'] };
        expect(comparableCoverage(read({ suites: [browser] }),
            read({ suites: [{ ...browser, selected: ['PDF'], notSelected: ['EPUB'] }] }))).toBe(false);
        expect(() => read({ suites: [{ ...browser, selected: 'EPUB' }] })).toThrow();
    });

    it.each([{ version: 2 }, { status: 'success' }, { elements: [] }, { runtime: [{ ...pair }] },
        { relations: [{ ...pair, evidence: null }] }, { coverage: { gaps: [] } }, { scores: [] }])(
        'rejects an unsupported or malformed report %o', patch => {
            expect(() => readArchitecture({ ...report, ...patch })).toThrow();
        },
    );

    it('resolves standard and custom locations within a nested project', () => {
        const standard = { root: 'demo/', definition: 'demo/architecture.json', report: 'demo/dist/architecture/report.json' };
        for (const path of [standard.report, standard.definition]) {
            expect(pathsFor({ path, name: '' })).toMatchObject(standard);
        }
        expect(pathsFor({ path: 'saved/report.json', definition: '/demo/project.json', name: '' }))
            .toMatchObject({ root: 'demo/', definition: 'demo/project.json', folder: 'saved/' });
        expect(pathsFor({ path: 'demo/dist/architecture-with-tests/report.json', name: '' }))
            .toMatchObject({ root: 'demo/', definition: 'demo/architecture.json', folder: 'demo/dist/architecture-with-tests/' });
    });
});
