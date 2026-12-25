import { useId, useState } from 'react';
import { InputNumber } from 'antd';
import { AsyncList, Tooltip } from '@kiao-dashboard-core';
import { Evidence, Picker, Status, type ViewProps } from './shared';
import type { Architecture, Counters, TestCoverage } from './model';
import styles from './Evaluations.module.css';

const testMetrics: Record<string, string> = {
    goStatements: 'Go statements covered (%)', jsStatements: 'JS/TS statements covered (%)',
    jsLines: 'JS/TS lines covered (%)', jsBranches: 'JS/TS branches covered (%)',
    jsFunctions: 'JS/TS functions covered (%)',
};
const titles: Record<string, string> = {
    ...testMetrics,
    cohesion: 'Cohesion (%)', coupling: 'Coupling (%)', units: 'Units', pairs: 'Internal pairs',
    possible: 'Possible pairs', internal: 'Internal arcs', outgoing: 'Outgoing arcs',
    incoming: 'Incoming arcs', total: 'Originating arcs', neighbours: 'Neighbours',
};
const nameOf = (key: string) => Object.hasOwn(titles, key) ? titles[key] : key;
const percent = (key: string) => key === 'cohesion' || key === 'coupling' || Object.hasOwn(testMetrics, key);

function fraction(count?: Counters[string]) {
    return count?.total ? count.covered.toLocaleString() + ' / ' + count.total.toLocaleString() : '—';
}

function SuiteResult({ suite }: { suite: TestCoverage['suites'][number] }) {
    const problems = [
        ...(suite.prerequisites ?? []).filter(p => p.missing).map(p => p.name + ' · ' + p.missing),
        ...(suite.omissions ?? []).map(o => 'Skipped · ' + o.name + ' · ' + o.reason),
        ...(suite.failures ?? []).map(name => 'Failed · ' + name),
        ...(suite.failedPackages ?? []).map(name => 'Package failed · ' + name),
        ...(suite.interrupted ?? []).map(name => 'Interrupted · ' + name),
        ...(suite.flaky ?? []).map(name => 'Passed on retry · ' + name),
        ...(suite.gaps ?? []).map(name => 'Instrumentation · ' + name),
    ];
    const partial = suite.skipped || suite.notSelected?.length || suite.gaps?.length || suite.flaky?.length;
    const result = <>{suite.id} · <Status value={suite.failed ? 'failed' : partial ? 'partial' : 'complete'} />
        {suite.available !== undefined && <> · {suite.passed} / {suite.available} passed</>} · {suite.skipped} skipped
        {!!suite.notSelected?.length && <> · {suite.notSelected.length} outside selection</>}</>;
    return problems.length || suite.selected ? <details className={styles.line}>
        <summary>{result}</summary>
        {suite.date && <div>Imported run · {new Date(suite.date).toLocaleString()}</div>}
        <div className="kiao-zebra-rows">{problems.map((text, index) => <div key={index}>{text}</div>)}</div>
        {suite.selected && <details>
            <summary>Selected scenarios · {suite.selected.length}</summary>
            <div className="kiao-zebra-rows">{suite.selected.map((text, index) => <div key={index}>{text}</div>)}</div>
        </details>}
    </details> : <div className={styles.line}>{result}</div>;
}

function TestDetails({ model, selected, root, metric }: Omit<ViewProps, 'select'> & { metric: string }) {
    const tests = model.testCoverage;
    if (!tests) return null;
    const owners = new Set(model.elements.filter(e => selected && (e.id === selected.id || e.parent === selected.id)).map(e => e.id));
    const files = tests.files.filter(f => owners.has(f.owner));
    const skipped = tests.suites.reduce((n, s) => n + s.skipped, 0);
    const missing = tests.files.filter(f => !Object.values(f.counts ?? {}).some(n => n.total)).length;
    const browser = tests.suites.find(s => s.browserInputs);
    const overall = tests.overall?.[metric];
    return <>
        <details className={tests.status === 'failed' ? styles.notice : styles.caption}>
            <summary>Test coverage · <Status value={tests.status} /> · {new Date(tests.date).toLocaleString()}
                {' · '}{skipped} skipped tests · {missing} files without counters
                {!!tests.browserSpecs && (browser ? ' · Playwright included' : ' · Playwright separate')}</summary>
            {!!tests.browserSpecs && !browser && <div>Playwright · {tests.browserSpecs} spec files · Run separately and import coverage to include browser scenarios.</div>}
            <div className="kiao-zebra-rows">{tests.suites.map(s => <SuiteResult key={s.id} suite={s} />)}</div>
            <div>Test inputs {tests.inputs}</div>
            <div>Only instrumented code contributes to the percentages. Tests run independently of the dependency check.</div>
        </details>
        {overall && overall.total > 0 && <div>All measured files · <b>{(overall.covered / overall.total).toLocaleString(
            undefined, { style: 'percent', maximumFractionDigits: 2 })}</b> · {fraction(overall)}</div>}
        {selected && Object.hasOwn(testMetrics, metric) && <details key={selected.id + metric} className={styles.detail}>
            <summary>{selected.id} · {fraction(tests.totals[selected.id]?.[metric])} · {files.length} files</summary>
            <div className="kiao-zebra-rows">
                {files.map(f => <div key={f.file} className={styles.fileCount}>
                    <div>
                        <Evidence root={root} proof={f} />
                        {!!f.contributors?.length && <div className={styles.caption}>{f.contributors.join(' · ')}</div>}
                        {f.gap && <div>{f.gap}</div>}
                        {f.reason && <div>{f.reason}</div>}
                    </div>
                    <span>{fraction(f.counts?.[metric])}
                        {f.status && f.status !== 'complete' && <><br /><Status value={f.status} /></>}
                    </span>
                </div>)}
            </div>
        </details>}
    </>;
}

export function rank(model: Architecture, key: string, minimum: number | null, maximum: number | null, kind: string) {
    return model.elements.filter(e => !kind || e.kind === kind).map(e => {
        const score = model.scores.get(e.id)?.[key];
        return { id: e.id, value: typeof score === 'number' ? score * (percent(key) ? 100 : 1) : null };
    }).filter(r => r.value === null ? minimum === null && maximum === null :
        (minimum === null || r.value >= minimum) && (maximum === null || r.value <= maximum))
        .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.id.localeCompare(b.id));
}

export function Metrics({ model, selected, select, root }: ViewProps) {
    const [metric, setMetric] = useState('coupling');
    const [kind, setKind] = useState('');
    const [min, setMin] = useState<number | null>(null);
    const [max, setMax] = useState<number | null>(null);
    const errorId = useId();
    const keys = [...new Set([...model.scores.values()].flatMap(row => Object.keys(row)))];
    if (model.testCoverage) for (const k of Object.keys(testMetrics)) if (!keys.includes(k)) keys.push(k);
    if (!keys.length) return <AsyncList empty="No measurements in this snapshot." />;
    const key = keys.includes(metric) ? metric : keys[0];
    const rows = rank(model, key, min, max, kind);
    const lower = Math.min(0, ...rows.map(r => r.value ?? 0));
    const upper = percent(key) ? 100 : Math.max(0, ...rows.map(r => r.value ?? 0));
    const range = upper - lower || 1;
    const focus = selected && model.scores.get(selected.id);
    const invalid = min !== null && max !== null && min > max;
    const format = (value: number | null) => value === null ? '—' :
        value.toLocaleString(undefined, { maximumFractionDigits: 2 }) + (percent(key) ? '%' : '');

    return <div className={styles.section}>
        <div className={styles.row}>
            <Picker label="Metric" value={key} onChange={value => { setMetric(value); setMin(null); setMax(null); }}
                options={keys.map(value => ({ value, label: nameOf(value) }))} />
            <Picker label="Element type" value={kind} onChange={setKind} options={[
                { value: '', label: 'All types' }, ...[...new Set(model.elements.map(e => e.kind))].map(value => ({ label: value, value })),
            ]} />
            <Tooltip title={<strong>Minimum value</strong>} trigger={['hover', 'focus']}>
                <InputNumber size="small" aria-label="Minimum value" placeholder="Min" value={min} onChange={setMin}
                    aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined} status={invalid ? 'error' : undefined} />
            </Tooltip>
            <Tooltip title={<strong>Maximum value</strong>} trigger={['hover', 'focus']}>
                <InputNumber size="small" aria-label="Maximum value" placeholder="Max" value={max} onChange={setMax}
                    aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined} status={invalid ? 'error' : undefined} />
            </Tooltip>
        </div>
        {invalid && <div role="alert" id={errorId}>Set the minimum below or equal to the maximum.</div>}
        <div className={styles.caption}>
            {key === 'coupling' && 'Outgoing arcs divided by all arcs originating inside the element. '}
            {key === 'cohesion' && 'Connected internal pairs divided by possible pairs. '}
            {Object.hasOwn(testMetrics, key) && 'Covered items divided by measurable items. Select an element for file counts. '}
            A dash means undefined. Filters leave the verdict unchanged.
        </div>
        <TestDetails model={model} selected={selected} root={root} metric={key} />
        {focus && <div className={styles.focus}>
            {selected.id} · {keys.filter(k => k in focus).map(k => <span key={k}>{nameOf(k)} <b>{focus[k]?.toLocaleString(undefined, {
                style: percent(k) ? 'percent' : 'decimal', maximumFractionDigits: 2,
            }) ?? '—'}</b> </span>)}
        </div>}
        {!invalid && (rows.length ? <div className={styles.ranking} role="group" aria-label={nameOf(key)}>
            {rows.map(({ id, value }) => <button key={id} aria-pressed={id === selected?.id} onClick={() => select(id)}>
                <span>{id}</span>
                <span className={styles.track}><span style={{
                    width: Math.abs(value ?? 0) * 100 / range + '%',
                    marginInlineStart: (Math.min(0, value ?? 0) - lower) * 100 / range + '%',
                }} /></span>
                <b>{format(value)}</b>
            </button>)}
        </div> : <AsyncList empty="No measurements match these filters." />)}
    </div>;
}
