import { useState } from 'react';
import { AsyncList } from '@kiao-dashboard-core';
import { inScope } from './model';
import { Call, Evidence, Picker, Status, type ViewProps } from './shared';
import styles from './Evaluations.module.css';

export function Conformance({ model, selected, select, root }: ViewProps) {
    const [filter, setFilter] = useState('all');
    const { coverage } = model;
    if (!coverage) return <AsyncList empty="Run the conformance check to see its findings." />;
    const matches = inScope(model, selected?.id);
    const issues = [...model.violations, ...coverage.gaps].filter(matches);
    const reviews = model.relations.filter(r => r.status === 'review' && matches(r));
    const calls = model.runtime.filter(matches);
    const visible = (category: string) => filter === 'all' || filter === category;
    const endpoint = (id: string) => <button onClick={() => select(id)}>{id}</button>;
    const findings = [
        ...issues.filter(i => visible(i.blocking === undefined ? 'violations' : 'gaps')).map((item, i) =>
            <li key={'issue' + i}>
                <Status value={item.blocking === undefined ? 'forbidden' : item.blocking ? 'blocking' : 'gap'} />
                {' '}{item.kind} {item.rule && <b>{item.rule}</b>}
                {item.from && item.to && <> · {endpoint(item.from)} → {endpoint(item.to)}</>}
                {item.detail && <div>{item.detail}</div>}
                {item.file && <Evidence root={root} proof={{ ...item, file: item.file }} />}
            </li>),
        ...(visible('gaps') && !selected ? coverage.partial : []).map((text, i) =>
            <li key={'partial' + i}><Status value="partial" /> {text}</li>),
        ...(visible('review') ? reviews : []).map((r, i) =>
            <li key={'review' + i}><Status value="review" /> {endpoint(r.from)} → {endpoint(r.to)} · {r.type} × {r.occurrences}
                <Evidence root={root} proof={r.evidence} /></li>),
        ...calls.filter(c => visible(c.status ?? '')).sort((a, b) => Number(a.status === 'verified') - Number(b.status === 'verified'))
            .map((call, i) => <li key={'call' + i}>
                {endpoint(call.from)} → {endpoint(call.to)}
                <Call call={call} root={root} />
            </li>),
    ];
    return <div className={styles.section}>
        <div className={styles.row}>
            <Picker label="Findings" value={filter} onChange={setFilter} options={[
                { value: 'all', label: 'All findings and contracts' },
                { value: 'violations', label: 'Violations' }, { value: 'gaps', label: 'Coverage gaps' },
                { value: 'review', label: 'Imports to review' }, { value: 'unverified', label: 'Unverified calls' },
                { value: 'forbidden', label: 'Contract mismatches' }, { value: 'verified', label: 'Verified calls' },
            ]} />
            <span>Project coverage · {coverage.analyzed} analyzed · {coverage.excluded.length} excluded · {coverage.inventoried} inventoried</span>
        </div>
        {findings.length ? <ul className={styles.findings}>{findings}</ul>
            : <AsyncList empty="No findings or contracts match this selection." />}
    </div>;
}
