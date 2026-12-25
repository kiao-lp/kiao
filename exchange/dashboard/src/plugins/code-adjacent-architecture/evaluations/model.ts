export type Verdict = 'conformant' | 'partial' | 'incomplete' | 'forbidden';
export type Decision = 'allowed' | 'forbidden' | 'review';
export type Element = { id: string; kind: string; description: string; root?: string; parent?: string };
export type Rule = { id: string; from: string[]; within?: string; only?: string[]; allow?: string[]; deny?: string[] };
export type Pair = { from: string; to: string };
export type Proof = { file: string; line?: number; pointer?: string; specifier?: string };
export type Boundary = Pair & { status: Decision; rule?: string };
export type Relation = Boundary & { occurrences: number; type: string; evidence: Proof };
export type Contract = Pair & {
    id: string; when: string; origin?: string; route?: string;
    status?: 'verified' | 'forbidden' | 'unverified'; detail?: string; evidence?: Proof[];
    observed?: Partial<Pair> & { route?: string; origin?: string };
};
export type Issue = Partial<Pair> & Partial<Proof> & { kind: string; blocking?: boolean; detail?: string; rule?: string };
export type Measures = Record<string, number | null>;
export type Counters = Record<string, { covered: number; total: number }>;
export type TestCoverage = {
    date: string; inputs: string; status: 'complete' | 'partial' | 'failed';
    browserSpecs?: number;
    suites: {
        id: string; failed: boolean; skipped: number; available?: number; passed?: number;
        failures?: string[]; interrupted?: string[]; failedPackages?: string[];
        selected?: string[]; notSelected?: string[]; gaps?: string[]; flaky?: string[];
        browserInputs?: string; date?: string;
        omissions?: { name: string; reason: string }[];
        prerequisites?: { name: string; missing?: string }[];
    }[];
    overall?: Counters;
    totals: Record<string, Counters>;
    files: {
        file: string; owner: string; counts?: Counters; reason?: string; gap?: string;
        status?: 'complete' | 'partial' | 'failed' | 'unmeasured'; suites?: string[]; contributors?: string[];
    }[];
};
export type Architecture = {
    elements: Element[];
    rules: Rule[];
    runtime: Contract[];
    status?: Verdict;
    revision?: { git: string | null; inputs: string };
    boundaries?: Boundary[];
    relations: Relation[];
    assembly: Pair[];
    build: { task: string; prerequisite: string }[];
    prerequisites: (Pair & Proof)[];
    violations: Issue[];
    coverage?: { gaps: Issue[]; partial: string[]; inventoried: number; analyzed: number; excluded: unknown[] };
    testCoverage?: TestCoverage;
    scores: Map<string, Measures>;
};

const object = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(s => typeof s === 'string');
const optional = (value: unknown) => value === undefined || typeof value === 'string';
const id = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const items = (value: unknown, valid: (row: Record<string, unknown>) => boolean) =>
    Array.isArray(value) && value.every(row => object(row) && valid(row));
const proof = (value: unknown) => object(value) && id(value.file) && optional(value.pointer) &&
    optional(value.specifier) && (value.line === undefined || Number.isInteger(value.line));
const issue = (v: Record<string, unknown>) => id(v.kind) && optional(v.detail) && optional(v.rule) &&
    optional(v.from) && optional(v.to) && (v.file === undefined || proof(v));

function readTestCoverage(raw: unknown, ids: Set<string>): TestCoverage | undefined {
    if (raw === undefined) return undefined;
    const integer = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
    const counts = (value: unknown) => object(value) && Object.values(value).every(n =>
        object(n) && integer(n.covered) && integer(n.total) && n.covered <= n.total);
    if (!object(raw) || !id(raw.date) || !Number.isFinite(Date.parse(raw.date)) || !id(raw.inputs) ||
        !['complete', 'partial', 'failed'].some(s => s === raw.status) ||
        (raw.browserSpecs !== undefined && !integer(raw.browserSpecs)) ||
        !items(raw.suites, s => id(s.id) && typeof s.failed === 'boolean' && integer(s.skipped) &&
            optional(s.browserInputs) && optional(s.date) &&
            (s.available === undefined || integer(s.available) && integer(s.passed) && s.passed + s.skipped <= s.available) &&
            [s.failures, s.interrupted, s.failedPackages, s.selected, s.notSelected, s.gaps, s.flaky]
                .every(names => names === undefined || strings(names)) &&
            (s.omissions === undefined || items(s.omissions, o => id(o.name) && id(o.reason))) &&
            (s.prerequisites === undefined || items(s.prerequisites, p => id(p.name) && optional(p.missing)))) ||
        (raw.overall !== undefined && !counts(raw.overall)) ||
        !object(raw.totals) || !Object.entries(raw.totals).every(([key, value]) => ids.has(key) && counts(value)) ||
        !items(raw.files, f => id(f.file) && id(f.owner) && ids.has(f.owner) &&
            optional(f.gap) && [f.suites, f.contributors].every(names => names === undefined || strings(names)) &&
            (f.status === undefined || ['complete', 'partial', 'failed', 'unmeasured'].some(s => s === f.status)) &&
            (f.counts === undefined ? id(f.reason) : counts(f.counts) && f.reason === undefined))) {
        throw new Error('Invalid test coverage');
    }
    return raw as TestCoverage;
}

export function comparableCoverage(a: TestCoverage, b: TestCoverage) {
    if (a.inputs !== b.inputs || a.status === 'failed' || b.status === 'failed') return false;
    // Identical inputs can still produce different scopes, e.g. without Docker.
    const scope = (t: TestCoverage) => JSON.stringify([
        t.suites.map(s => [s.id, s.available, s.skipped, s.omissions?.map(o => o.name).sort(),
            s.browserInputs, s.selected?.toSorted(), s.gaps?.toSorted(), s.flaky?.toSorted()]).sort(),
        t.files.map(f => [f.file, f.suites, f.contributors, f.gap, f.reason,
            Object.entries(f.counts ?? {}).map(([key, n]) => [key, n.total]).sort()]).sort(),
    ]);
    return scope(a) === scope(b);
}

function measures(raw: unknown, ids: Set<string>) {
    if (!object(raw)) throw new Error('Invalid scores');
    const result = new Map<string, Measures>();
    for (const [key, scores] of Object.entries(raw)) {
        if (!ids.has(key) || !object(scores)) throw new Error('Unknown element or missing scores');
        // The report also contains lists of neighbours. Only scalar measures belong in the chart.
        result.set(key, Object.fromEntries(Object.entries(scores).filter((entry): entry is [string, number | null] =>
            entry[1] === null || Number.isFinite(entry[1]))));
    }
    return result;
}

/** Read the evaluated snapshot as a unit. A separate definition never supplies a missing verdict. */
export function readArchitecture(raw: unknown, definition = false): Architecture {
    if (!object(raw) || raw.version !== 1 || !Array.isArray(raw.elements) || !raw.elements.length ||
        !items(raw.elements, e => id(e.id) && id(e.kind) && typeof e.description === 'string' && optional(e.root) && optional(e.parent)) ||
        !items(raw.rules, r => id(r.id) && strings(r.from) && optional(r.within) &&
            [r.allow, r.deny, r.only].filter(v => v !== undefined).length === 1 && strings(r.allow ?? r.only ?? r.deny))) {
        throw new Error('Invalid architecture model');
    }
    const elements: Element[] = raw.elements;
    const ids = new Set(elements.map(e => e.id));
    const pair = (r: Record<string, unknown>) => id(r.from) && id(r.to) && ids.has(r.from) && ids.has(r.to);
    const boundary = (r: Record<string, unknown>) => pair(r) && optional(r.rule) &&
        (r.status === 'allowed' || r.status === 'forbidden' || r.status === 'review');
    // Definitions may reference plugins which only exist after resolving the catalogue.
    if (ids.size !== elements.length || elements.some(e => e.parent && !ids.has(e.parent)) ||
        !items(raw.runtime, c => id(c.id) && id(c.when) && id(c.from) && id(c.to) && optional(c.route) && optional(c.origin) &&
            (definition ? c.status === undefined : pair(c) && ['verified', 'unverified', 'forbidden'].some(s => s === c.status) &&
                optional(c.detail) && items(c.evidence, proof) && (c.observed === undefined || (object(c.observed) &&
                    [c.observed.to, c.observed.from, c.observed.route, c.observed.origin].every(optional)))))) {
        throw new Error('Invalid elements or contracts');
    }
    const model = { elements, runtime: raw.runtime as Contract[], rules: raw.rules as Rule[] };
    if (definition) return { ...model, relations: [], assembly: [], build: [], prerequisites: [], violations: [], scores: new Map() };

    const coverage = raw.coverage;
    if (!object(raw.revision) || !id(raw.revision.inputs) || !(raw.revision.git === null || id(raw.revision.git)) ||
        !['conformant', 'partial', 'incomplete', 'forbidden'].some(s => raw.status === s) ||
        !object(coverage) || !Number.isInteger(coverage.inventoried) || !Number.isInteger(coverage.analyzed) ||
        !Array.isArray(coverage.excluded) || !items(coverage.gaps, issue) || !strings(coverage.partial) ||
        !items(raw.violations, issue) || !items(raw.relations, r => boundary(r) && id(r.type) &&
            Number.isInteger(r.occurrences) && proof(r.evidence)) ||
        (raw.boundaries !== undefined && !items(raw.boundaries, boundary)) ||
        !items(raw.assembly, pair) || !items(raw.prerequisites, p => pair(p) && proof(p)) ||
        !items(raw.build, b => id(b.task) && b.prerequisite != null)) throw new Error('Invalid evaluation');

    return {
        ...model, revision: raw.revision as Architecture['revision'], status: raw.status as Verdict,
        coverage: coverage as Architecture['coverage'], violations: raw.violations as Issue[],
        relations: raw.relations as Relation[], boundaries: raw.boundaries as Boundary[] | undefined,
        assembly: raw.assembly as Pair[], prerequisites: raw.prerequisites as Architecture['prerequisites'],
        build: (raw.build as { task: string; prerequisite: unknown }[]).map(b => ({
            task: b.task, prerequisite: typeof b.prerequisite === 'string' ? b.prerequisite : JSON.stringify(b.prerequisite),
        })),
        scores: measures(raw.scores, ids), testCoverage: readTestCoverage(raw.testCoverage, ids),
    };
}

export function withMetrics(model: Architecture, raw: unknown): Architecture {
    if (!model.revision || !object(raw) || raw.inputs !== model.revision.inputs) throw new Error('Different inputs');
    const extra = measures(raw.scores, new Set(model.elements.map(e => e.id)));
    const scores = new Map(model.scores);
    const reserved = new Set([...scores.values()].flatMap(row => Object.keys(row)));
    for (const [key, row] of extra) {
        if (!Object.keys(row).length || Object.keys(row).some(name => reserved.has(name))) throw new Error('Invalid metric name');
        scores.set(key, { ...scores.get(key), ...row });
    }
    return { ...model, scores };
}

export type Cell = { policy?: Boundary; imports: Relation[]; calls: Contract[] };
export function matrix(model: Architecture) {
    const rows = new Map<string, Map<string, Cell>>();
    function get({ from, to }: Pair) {
        if (!rows.has(from)) rows.set(from, new Map());
        const row = rows.get(from)!;
        if (!row.has(to)) row.set(to, { imports: [], calls: [] });
        return row.get(to)!;
    }
    for (const rule of model.boundaries ?? []) get(rule).policy = rule;
    for (const relation of model.relations) {
        const cell = get(relation);
        cell.policy ??= relation;
        cell.imports.push(relation);
    }
    for (const call of model.runtime) get(call).calls.push(call);
    return rows;
}

export function inScope(model: Architecture, selected?: string) {
    const ids = new Set(model.elements.filter(e => e.id === selected || e.parent === selected).map(e => e.id));
    return (item: Partial<Pair> & { file?: string }) => {
        if (!selected || ids.has(item.from ?? '') || ids.has(item.to ?? '')) return true;
        if (!item.file) return false;
        const owner = model.elements.filter(e => e.root && (item.file === e.root || item.file?.startsWith(e.root + '/')))
            .sort((a, b) => b.root!.length - a.root!.length)[0];
        return !!owner && ids.has(owner.id);
    };
}
