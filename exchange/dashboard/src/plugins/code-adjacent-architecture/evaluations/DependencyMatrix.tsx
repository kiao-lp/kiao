import { useMemo, useState, type KeyboardEvent } from 'react';
import { AsyncList, Tooltip } from '@kiao-dashboard-core';
import { type Cell, type Pair, matrix } from './model';
import { Call, Evidence, Picker, Policy, Status, type ViewProps } from './shared';
import styles from './Evaluations.module.css';

function count(cell?: Cell) {
    return cell?.imports.reduce((sum, relation) => sum + relation.occurrences, 0) ?? 0;
}

// Keep one tab stop in the grid even for projects with thousands of pairs.
function moveCell(event: KeyboardEvent<HTMLTableElement>) {
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    const cell = (event.target as HTMLElement).closest('td');
    if (!cell || (!dx && !dy)) return;
    event.preventDefault();
    const rows = event.currentTarget.rows;
    let y = (cell.parentElement as HTMLTableRowElement).rowIndex + dy;
    let x = cell.cellIndex + dx;
    if (y === x) { y += dy; x += dx; }
    if (y > 0 && x > 0) rows[y]?.cells[x]?.querySelector('button')?.focus();
}

function Detail({ model, root, select, pair, cell }: ViewProps & { pair: Pair; cell?: Cell }) {
    const { from, to } = pair;
    const rule = model.rules.find(r => r.id === cell?.policy?.rule);
    return <div className={styles.detail}>
        <button onClick={() => select(from)}>{from}</button> → <button onClick={() => select(to)}>{to}</button>
        {' · '}Imports <Status value={cell?.policy?.status ?? (model.boundaries ? 'unclassified' : 'not resolved')} />
        {rule && <Policy rule={rule} />}
        {cell?.imports.map((rel, i) => <div key={i} className={styles.line}>
            <b>{rel.occurrences} {rel.type}</b> · <Status value={rel.status} />
            <Evidence root={root} proof={rel.evidence} />
        </div>)}
        {model.status && !count(cell) && <div>No imports observed.</div>}
        {cell?.calls.map((call, i) => <Call call={call} key={i} root={root} />)}
    </div>;
}

function symbol(cell: Cell | undefined, runtime: boolean) {
    if (runtime) {
        if (!cell?.calls.length) return ['·', 'No contract', ''];
        const states = cell.calls.map(call => call.status);
        if (states.includes('forbidden')) return ['×', 'Contract mismatch', styles.violation];
        if (states.includes('unverified')) return ['?', 'Unverified', styles.review];
        return states.includes('verified') ? ['✓', 'Verified', styles.allowed] : ['○', 'Declared', styles.neutral];
    }
    const n = count(cell);
    switch (cell?.policy?.status) {
        case 'allowed': return [n ? String(n) : '+', 'Allowed', styles.allowed];
        case 'forbidden': return [n ? '!' + n : '×', 'Forbidden', n ? styles.violation : styles.denied];
        case 'review': return ['?' + n, 'Review', styles.review];
        default: return ['·', 'No resolved rule', ''];
    }
}

export function DependencyMatrix(props: ViewProps) {
    const { model, selected, select } = props;
    const rows = useMemo(() => matrix(model), [model]);
    const [mode, setMode] = useState('imports');
    const [pair, setPair] = useState<Pair>();
    const [direction, setDirection] = useState('out');
    const runtime = mode === 'runtime';
    const ids = model.elements.map(e => e.id);
    const incoming = !!selected && direction === 'in';
    const focus = selected?.id;
    const active = pair && ids.includes(pair.from) && ids.includes(pair.to) &&
        (!focus || (incoming ? pair.to : pair.from) === focus) ? pair : undefined;
    const cellFor = (from: string, to: string) => rows.get(from)?.get(to);
    return <div className={styles.section}>
        <div className={styles.row}>
            {!selected && <Picker label="Matrix layer" value={mode} onChange={setMode} options={[
                { value: 'imports', label: 'Import policy and counts' }, { value: 'runtime', label: 'Runtime contracts' },
            ]} />}
            {selected && <Picker label="Direction" value={direction} onChange={setDirection} options={[
                { value: 'out', label: 'Dependencies' }, { value: 'in', label: 'Consumers' },
            ]} />}
        </div>
        <div className={styles.caption}>{selected ? 'Select a name to see its rule, calls and source locations.' : runtime
            ? '✓ Verified · ? Unverified · × Mismatch · ○ Declared. Select a cell for all contracts.'
            : '+ Allowed · × Forbidden · Number of imports observed · ! Violation · ? Review · Dot for no resolved rule.'}</div>
        {(!runtime || selected) && !model.boundaries && <div className={styles.notice}>
            This snapshot has no expanded rules. Run a new check to resolve unobserved pairs.
        </div>}
        {active && <Detail {...props} pair={active} cell={cellFor(active.from, active.to)} />}
        {focus ? <div className={styles.tableWrap}>
            <table className={styles.matrix} aria-label="Element dependencies">
                <thead><tr><th>{incoming ? 'Consumer' : 'Destination'}</th><th>Import policy</th><th>Imports</th><th>Runtime</th></tr></thead>
                <tbody>{ids.filter(id => id !== focus).map(id => {
                    const [from, to] = incoming ? [id, focus] : [focus, id];
                    const cell = cellFor(from, to);
                    return <tr key={id} className={active?.from === from && active.to === to ? styles.chosen : undefined}>
                        <th scope="row"><button onClick={() => setPair({ from, to })}>{id}</button></th>
                        <td><Status value={cell?.policy?.status ?? (model.boundaries ? 'unclassified' : 'not resolved')} /></td>
                        <td>{model.status ? count(cell) : '—'}</td>
                        <td>{cell?.calls.length ? cell.calls.map((c, i) => <Status key={i} value={c.status ?? 'declared'} />) : '—'}</td>
                    </tr>;
                })}</tbody>
            </table>
        </div> : <div className={styles.tableWrap}>
            <table className={styles.grid} aria-label="Directed dependency matrix" onKeyDown={moveCell}>
                <thead><tr><th>From ↓<br />To →</th>
                    {ids.map(id => <th key={id} scope="col">
                        <Tooltip title={<strong>{id}</strong>} trigger={['hover', 'focus']}>
                            <button onClick={() => select(id)}>{id}</button>
                        </Tooltip>
                    </th>)}
                </tr></thead>
                <tbody>{ids.map(from => <tr key={from}>
                    <th scope="row"><button onClick={() => select(from)}>{from}</button></th>
                    {ids.map(to => {
                        if (from === to) return <td key={to} className={styles.diagonal}>—</td>;
                        const cell = cellFor(from, to);
                        const [label, desc, style] = symbol(cell, runtime);
                        return <td key={to} className={style}>
                            <button aria-label={from + ' → ' + to + ' · ' + desc + (runtime || !model.status ? '' : ' · ' + count(cell) + ' imports')}
                                tabIndex={from === (active?.from ?? ids[0]) && to === (active?.to ?? ids[1]) ? 0 : -1}
                                aria-pressed={active?.from === from && active.to === to}
                                onClick={() => setPair({ from, to })}>{label}</button>
                        </td>;
                    })}
                </tr>)}</tbody>
            </table>
        </div>}
        <details className={styles.rules} open={!model.boundaries || undefined}>
            <summary>Declared import rules ({model.rules.length})</summary>
            {!model.rules.length && <AsyncList empty="No import rules." />}
            {model.rules.map(rule => <Policy key={rule.id} rule={rule} />)}
        </details>
    </div>;
}
