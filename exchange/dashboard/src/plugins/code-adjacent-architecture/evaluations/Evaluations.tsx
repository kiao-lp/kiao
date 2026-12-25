import { useEffect, useState } from 'react';
import { Tabs } from 'antd';
import { AsyncList, lazyComponent, useWorkerClient } from '@kiao-dashboard-core';
import type { Source } from '../architectureFile';
import { type Project, type Loaded, dateLabel, inspect, readSnapshot } from './sources';
import type { Architecture } from './model';
import { Picker, Status, type ViewProps } from './shared';
import { DependencyMatrix } from './DependencyMatrix';
import { Conformance } from './Conformance';
import { Metrics } from './Metrics';
import styles from './Evaluations.module.css';

const ArchitectureMap = lazyComponent(() => import('./ArchitectureMap'));
const views = [
    { key: 'map', label: 'Map', render: ArchitectureMap },
    { key: 'matrix', label: 'Matrix', render: DependencyMatrix },
    { key: 'conformance', label: 'Conformance', render: Conformance },
    { key: 'metrics', label: 'Metrics', render: Metrics },
];
const quantity = (n: number, name: string) => <span><b>{n}</b> {name}{n === 1 ? '' : 's'}</span>;

function Explorer({ model, root }: { model?: Architecture; root?: string }) {
    const [view, setView] = useState('map');
    const [selection, select] = useState('');
    if (!model || root === undefined) return null;
    const selected = model.elements.find(e => e.id === selection);
    const props: ViewProps = { model, root, selected, select };
    const reviews = model.relations.filter(r => r.status === 'review').length;
    const unverified = model.runtime.filter(c => c.status === 'unverified').length;

    return <>
        <div className={styles.summary}>
            <Status value={model.status ?? 'not evaluated'} />
            {quantity(model.elements.length, 'element')}
            {model.coverage && <>
                {quantity(model.relations.length, 'import relation')}
                {quantity(model.violations.length, 'violation')}
                {!!reviews && <span><b>{reviews}</b> to review</span>}
                {quantity(model.coverage.gaps.length, 'gap')}
                {quantity(unverified, 'unverified call')}
            </>}
            {model.revision && <details className={styles.revision}>
                <summary>{model.revision.git?.slice(0, 9) ?? 'Input digest'}</summary>
                {model.revision.git && <div>Git {model.revision.git}</div>}
                <div>Inputs {model.revision.inputs}</div>
            </details>}
        </div>
        <Tabs className={styles.navigation} size="small" tabBarGutter={10} activeKey={view} onChange={setView}
            tabBarExtraContent={<Picker label="Focus on an element" searchable value={selected?.id ?? ''} onChange={select}
                options={[{ label: 'All elements', value: '' }, ...model.elements.map(e => ({ label: e.id, value: e.id }))]} />}
            items={views.map(({ key, label, render: View }) => ({ key, label, children: key === view &&
                <div className={styles.section}>
                    {selected && <div className={styles.focus}>
                        {selected.parent && <><button onClick={() => select(selected.parent!)}>{selected.parent}</button> / </>}
                        <b>{selected.id}</b> · {selected.kind} · {selected.description}
                        {' '}<button onClick={() => select('')}>Clear focus</button>
                    </div>}
                    <View {...props} />
                </div>,
            }))} />
    </>;
}

function ProjectView({ source, paused }: { source: Source; paused: boolean }) {
    const client = useWorkerClient();
    const [choice, setChoice] = useState('latest');
    const [retry, setRetry] = useState(0);
    const [busy, setBusy] = useState(true);
    const [state, setState] = useState<Loaded & { project?: Project; choice?: string }>({});

    useEffect(() => {
        if (paused) return;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        let signature: string | undefined;
        // Poll small directory entries, not the full import inventory. Serialize reads
        // and detach the previous project before accepting any new snapshot.
        async function check() {
            try {
                if (document.hidden) return;
                const project = await inspect(client, source);
                if (stopped || project.signature === signature) return;
                const loaded = await readSnapshot(client, project, choice);
                if (stopped) return;
                signature = loaded.error ? undefined : project.signature;
                setState({ project, choice, ...loaded });
            } catch {
                signature = undefined;
                if (!stopped) setState({ choice, error: 'Could not read the project. Check the paths in Architecture sources.' });
            } finally {
                if (!stopped) {
                    setBusy(false);
                    timer = setTimeout(check, 5000);
                }
            }
        }
        setBusy(true);
        void check();
        return () => { stopped = true; clearTimeout(timer); };
    }, [client, source, choice, paused, retry]);

    const { project, error, notice, model } = state;
    const current = choice === state.choice;
    return <>
        {project && <div className={styles.row}>
            <Picker label="Evaluation snapshot" value={choice} onChange={setChoice} options={[
                { value: 'latest', label: project.current ? 'Latest · ' + dateLabel(project.current.lastModified) : 'Latest' },
                ...(project.declared ? [{ value: 'definition', label: 'Current definition' }] : []),
                ...project.history.map(run => ({ value: run.path, label: 'History · ' + run.label })),
            ]} />
        </div>}
        {(!current || (!model && busy)) && <AsyncList loading loadingLabel="Reading evaluation" />}
        {current && error && <AsyncList error={error} onRetry={() => setRetry(r => r + 1)} retrying={busy} />}
        {current && notice && <div role="status" className={styles.notice}>{notice}</div>}
        <Explorer model={current ? model : undefined} root={project?.root} />
    </>;
}

export default function Evaluations({ sources, loading, paused }: { sources: Source[]; loading: boolean; paused: boolean }) {
    const [path, setPath] = useState('');
    const source = sources.find(item => item.path === path) ?? sources[0];
    if (!source) return <AsyncList loading={loading} loadingLabel="Reading sources"
        empty={!loading && 'Add report.json or architecture.json in Architecture sources to explore a project.'} />;
    return <div className={'kiao-compact-form ' + styles.explorer} data-testid="architecture-evaluation">
        <div className={styles.row}>
            <Picker label="Architecture project" value={source.path} onChange={setPath}
                options={sources.map(s => ({ value: s.path, label: s.name.trim() || s.path }))} />
        </div>
        <ProjectView key={source.path} source={source} paused={paused || loading} />
    </div>;
}
