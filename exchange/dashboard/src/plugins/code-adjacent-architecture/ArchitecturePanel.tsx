import { useEffect, useMemo, useState } from 'react';
import { Input, Tabs } from 'antd';
import {
    FolderOpenOutlined, ReloadOutlined, SearchOutlined, SortAscendingOutlined, SortDescendingOutlined,
} from '@ant-design/icons';
import {
    AsyncList, CentralPanelControls, IconButton, Tooltip, encodedDcmsLinkOf, lazyComponent, linkToPassage,
    resolveInternalLink, useCentralStack, useIsCoarsePointer, useWorkerClient, writeDraggedFiles,
} from '@kiao-dashboard-core';
import { sourceListError, useArchitecture, useSources } from './Architecture-ctx';
import { type ArchitectureRecord, type Source, matchesQuery, sortByDate, sortById } from './architectureFile';
import { ARCHITECTURE_TAB_ID, SOURCES_PANEL_ID, type Kind, type Register, documentation, evaluationTab, registers } from './constants';
import { loadRecords } from './loadRecords';
import styles from './Architecture.module.css';

const SourcesPanel = lazyComponent(() => import('./SourcesPanel'));
const Evaluations = lazyComponent(() => import('./evaluations/Evaluations'));
type SortColumn = 'date' | 'id';

function recordLink(record: ArchitectureRecord) {
    const link = encodedDcmsLinkOf(record.path);
    return resolveInternalLink(record.heading ? linkToPassage(link, [{ start: record.heading }]) : link);
}

function RegisterTable({ register, records, query }: { register: Register; records: ArchitectureRecord[]; query: string }) {
    const isCoarse = useIsCoarsePointer();
    const [sort, setSort] = useState<{ column: SortColumn; direction: 'asc' | 'desc' }>({ column: 'date', direction: 'desc' });
    const toggleSort = (column: SortColumn) => setSort(current => ({
        column,
        direction: current.column === column && current.direction === 'asc' ? 'desc' : 'asc',
    }));
    const visible = useMemo(
        () => (sort.column === 'id' ? sortById : sortByDate)(records.filter(row => matchesQuery(row, query)), sort.direction),
        [records, query, sort],
    );
    if (!visible.length) return <AsyncList empty={`No ${register.key} match the filter.`} />;

    return <table className={styles.table} aria-label={register.label}>
        <thead>
            <tr>
                {(['date', 'id'] as const).map(column => (
                    <th key={column} aria-sort={sort.column === column ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
                        <button type="button" className={styles.sortable} onClick={() => toggleSort(column)}>
                            {column === 'date' ? 'Date' : 'ID'}
                            {sort.column === column && (sort.direction === 'desc' ? <SortDescendingOutlined aria-hidden /> : <SortAscendingOutlined aria-hidden />)}
                        </button>
                    </th>
                ))}
                <th>{register.column}</th>
                <th className={styles.status}>Status</th>
            </tr>
        </thead>
        <tbody>
            {visible.map(record => (
                <tr key={`${record.path}#${record.id}`} data-testid="architecture-row" draggable={!isCoarse}
                    onDragStart={!isCoarse ? event => writeDraggedFiles(event.dataTransfer, [{ path: record.path, isDirectory: false }]) : undefined}>
                    <td className={styles.nowrap}>{record.date}</td>
                    <td className={styles.nowrap}>{record.id}</td>
                    <td><a className={styles.title} href={recordLink(record)} draggable={false}>{record.title}</a></td>
                    <td className={styles.status}>{record.status}</td>
                </tr>
            ))}
        </tbody>
    </table>;
}

type LoadedRegister = Awaited<ReturnType<typeof loadRecords>> & { sources: Source[] };

function useRecords(kind: Kind, editing: boolean) {
    const client = useWorkerClient();
    const { items, loading, reload, error } = useSources(kind);
    const [loaded, setLoaded] = useState<Partial<Record<Kind, LoadedRegister>>>({});
    const result = loaded[kind];

    // Wait for the editor to close so typing a source name does not reread the whole folder.
    useEffect(() => {
        if (kind === 'evaluations' || editing || loading || error === 'read' || result?.sources === items) return;
        let cancelled = false;
        void loadRecords(client, kind, items).then(next => {
            if (!cancelled) setLoaded(prev => ({ ...prev, [kind]: { ...next, sources: items } }));
        });
        return () => { cancelled = true; };
    }, [client, kind, items, loading, error, editing, result]);

    const busy = loading || (kind !== 'evaluations' && error !== 'read' && result?.sources !== items);
    const problem = sourceListError(kind, error) ?? (result?.unreadable.length
        ? `Could not read ${result.unreadable.join(', ')}. Check the path in Architecture sources.` : undefined);
    return { busy, reload, problem, loaded };
}

export default function ArchitecturePanel() {
    const { kind, setKind, query, setQuery, sources } = useArchitecture();
    const { push, panels } = useCentralStack();
    const editing = panels.some(panel => panel.id === SOURCES_PANEL_ID);
    const { busy, reload, problem, loaded } = useRecords(kind, editing);
    const controls = <div className={styles.controls}>
        <IconButton label="Read the sources again" tooltip icon={<ReloadOutlined />} loading={busy}
            disabled={busy} aria-busy={busy} onClick={reload} />
        <IconButton label="Architecture sources" tooltip icon={<FolderOpenOutlined />} onClick={() => push({
            id: SOURCES_PANEL_ID, host: ARCHITECTURE_TAB_ID, label: 'Architecture sources', documentation, content: <SourcesPanel />,
        })} />
    </div>;

    return <div className={styles.panel} data-testid="architecture-panel">
        <CentralPanelControls caption="Architecture" />
        {kind !== 'evaluations' && <div className={`kiao-compact-form ${styles.toolbar}`}>
            <Tooltip title={<strong>Filter architecture records</strong>} trigger={['hover', 'focus']}>
                <Input size="small" prefix={<SearchOutlined aria-hidden />} placeholder="Filter by ID, title, tag, status, source…"
                    aria-label="Filter architecture records" value={query} onChange={event => setQuery(event.target.value)} allowClear />
            </Tooltip>
        </div>}
        <Tabs size="small" activeKey={kind} onChange={key => setKind(key as Kind)} tabBarGutter={8}
            tabBarExtraContent={controls}
            items={[...registers.map(register => {
                const records = loaded[register.key]?.records;
                const active = register.key === kind;
                return {
                    key: register.key,
                    label: register.label,
                    children: <div className={styles.body} aria-busy={active && busy}>
                        {active && <AsyncList error={problem} onRetry={reload} retrying={busy} />}
                        {records?.length ? <RegisterTable register={register} records={records} query={query} />
                            : active && !problem && <AsyncList loading={busy} loadingLabel={`Loading ${kind}`}
                                empty={sources[kind].items.length
                                    ? `No ${kind} found in these sources.`
                                    : `Add a source for ${kind} in Architecture sources.`} />}
                    </div>,
                };
            }), {
                key: evaluationTab.key, label: evaluationTab.label,
                children: <div className={styles.body}>
                    {kind === evaluationTab.key && <>
                        <AsyncList error={problem} onRetry={reload} retrying={busy} />
                        {!problem && <Evaluations sources={sources.evaluations.items} loading={busy} paused={editing} />}
                    </>}
                </div>,
            }]} />
    </div>;
}
