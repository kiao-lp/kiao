import { useId, useState } from 'react';
import { Input, Tabs, theme } from 'antd';
import { DeleteOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import {
    AsyncList, CardList, CardListItem, CentralPanelControls, IconButton, Tooltip,
    holdsDraggedFiles, readDraggedFiles, useConfirmation,
} from '@kiao-dashboard-core';
import { sourceListError, useArchitecture, useSources } from './Architecture-ctx';
import { displayNameOf, sourcePath, withSourcePaths } from './architectureFile';
import { type Kind, sourceTabs } from './constants';
import styles from './Architecture.module.css';

function PathInput({ label, value, onChange, placeholder, error, onEnter }: {
    label: string; value: string; onChange: (value: string) => void; placeholder: string; error?: string; onEnter?: () => void;
}) {
    const { token } = theme.useToken();
    const errorId = useId();
    return <div className={styles.path}>
        <Tooltip title={<><strong>{label}</strong>{' '}<span aria-hidden style={{ color: token.colorError }}>*</span></>}
            trigger={['hover', 'focus']}>
            <Input size="small" value={value} required aria-label={label} placeholder={placeholder}
                aria-invalid={!!error} aria-describedby={error ? errorId : undefined} status={error ? 'error' : undefined}
                onChange={event => onChange(event.target.value)} onPressEnter={onEnter} />
        </Tooltip>
        {error && <div id={errorId} role="alert" style={{ color: token.colorError }}>{error}</div>}
    </div>;
}

function SourceList({ register }: { register: typeof sourceTabs[number] }) {
    const { items, held, write, loading, error, reload } = useSources(register.key);
    const confirm = useConfirmation();
    const [draft, setDraft] = useState('');
    const [editing, setEditing] = useState<number>();
    const [pathDraft, setPathDraft] = useState<string>();
    const [dropping, setDropping] = useState(false);
    const [dropError, setDropError] = useState('');
    const folders = register.key === 'decisions';
    const reports = register.key === 'evaluations';
    const format = reports ? 'JSON' : 'Markdown';
    const problem = sourceListError(register.key, error);
    if (error === 'read') return <AsyncList error={problem} onRetry={reload} retrying={loading} />;

    function pathError(value: string, index?: number) {
        const path = sourcePath(value);
        if (!path) return 'Enter a source path.';
        if (!folders && !(reports ? /\.json$/i : /\.md$/i).test(path)) return `Enter the path to a ${format} file.`;
        if (items.some((item, i) => i !== index && item.path === path)) return 'This source is already listed.';
    }

    const addDraft = () => {
        if (pathError(draft)) return;
        write(withSourcePaths(held.current, [draft]));
        setDraft('');
        setDropError('');
    };

    return <div className={`kiao-compact-form ${styles.sources} ${dropping ? styles.dropActive : ''}`}
        onDragOver={event => {
            if (loading || !holdsDraggedFiles(event.dataTransfer)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
            setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={event => {
            setDropping(false);
            const files = readDraggedFiles(event.dataTransfer);
            if (loading || !files.length) return;
            event.preventDefault();
            event.stopPropagation();
            const valid: string[] = [];
            let problem: string | undefined;
            for (const file of files) {
                const path = folders && !file.isDirectory ? file.path.split('/').slice(0, -1).join('/') : file.path;
                const reason = !folders && file.isDirectory ? `Drop a ${format} file.` : pathError(path);
                if (reason) problem ??= reason;
                else valid.push(path);
            }
            setDropError(problem ?? '');
            if (valid.length) write(withSourcePaths(held.current, valid));
        }}>
        <AsyncList error={problem} onRetry={reload} retrying={loading} />
        <AsyncList loading={loading && !items.length} loadingLabel="Loading sources">
            <div className="kiao-form-stack">
                <div>{reports ? 'Drop report.json or architecture.json, or enter its path. Expand a source to connect additional files.'
                    : folders ? 'Drop a folder of decisions or enter its path.' : `Drop a ${register.key} file (.md) or enter its path.`}</div>
                <div className="kiao-form-row">
                    <PathInput label="New source path" value={draft} placeholder={items.length ? 'New source path' : register.example}
                        onChange={value => { setDraft(value); setDropError(''); }} onEnter={addDraft}
                        error={dropError || (draft ? pathError(draft) : undefined)} />
                    <IconButton label="Add source" tooltip icon={<PlusOutlined />} type="primary"
                        disabled={!!pathError(draft)} onClick={addDraft} />
                </div>
                <CardList label={`${register.column} sources`}>
                    {items.map((source, index) => {
                        const name = displayNameOf(source);
                        const update = (patch: Partial<typeof source>) =>
                            write(held.current.map((item, i) => i === index ? { ...item, ...patch } : item));
                        return <CardListItem key={index} name={name} metadata={editing !== index && source.path} expanded={editing === index}
                            onToggle={() => {
                                setEditing(editing === index ? undefined : index);
                                setPathDraft(undefined);
                            }}
                            menuItems={[{
                                key: 'remove', label: 'Remove source', icon: <DeleteOutlined aria-hidden />, danger: true,
                                onClick: () => confirm({
                                    title: `Remove source “${name}”?`, confirmText: 'Remove',
                                    description: `Its ${register.key} leave the table. The ${folders ? 'folder' : 'file'} stays in the store.`,
                                    onConfirm: () => {
                                        setEditing(undefined);
                                        write(held.current.filter(item => item !== source));
                                    },
                                }),
                            }]}>
                            <div className="kiao-form-row">
                                <PathInput label="Source path" value={pathDraft ?? source.path} placeholder={register.example}
                                    error={pathError(pathDraft ?? source.path, index)} onChange={path => {
                                        setPathDraft(path);
                                        if (!pathError(path, index)) update({ path: sourcePath(path) });
                                    }} />
                                <Tooltip title={<strong>Source name</strong>} trigger={['hover', 'focus']}>
                                    <Input size="small" className={styles.name} value={source.name} placeholder="Source name"
                                        aria-label="Source name" onChange={event => update({ name: event.target.value })} />
                                </Tooltip>
                            </div>
                            {reports && <div className="kiao-form-row">
                                {(['definition', 'metrics'] as const).map(key => {
                                    if (key === 'definition' && /(^|\/)architecture\.json$/.test(source.path)) return null;
                                    const label = key === 'definition' ? 'Project definition path' : 'Additional metrics path';
                                    return <Tooltip key={key} title={<strong>{label}</strong>} trigger={['hover', 'focus']}>
                                        <Input size="small" className={styles.name} value={source[key] ?? ''} placeholder={label}
                                            aria-label={label} onChange={event => update({ [key]: event.target.value })} />
                                    </Tooltip>;
                                })}
                            </div>}
                        </CardListItem>;
                    })}
                </CardList>
            </div>
        </AsyncList>
    </div>;
}

export default function SourcesPanel() {
    const { kind, setKind, sources } = useArchitecture();
    const { loading, reload } = sources[kind];
    return <>
        <CentralPanelControls caption="Architecture sources" />
        <Tabs className={styles.sourceTabs} size="small" tabBarGutter={8} activeKey={kind} onChange={key => setKind(key as Kind)}
            tabBarExtraContent={<IconButton label="Read the source list again" tooltip icon={<ReloadOutlined />}
                loading={loading} disabled={loading} aria-busy={loading} onClick={reload} />}
            items={sourceTabs.map(register => ({
                key: register.key, label: register.label, children: <SourceList register={register} />,
            }))} />
    </>;
}
