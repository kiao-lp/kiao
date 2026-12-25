import React, { useCallback, useEffect, useState } from 'react';
import { AsyncList, IconButton, Tooltip } from '@kiao-dashboard-core';
import { DisconnectOutlined, FolderOpenOutlined, WarningOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Select } from 'antd';
import { useAgents } from '../Agents-ctx';
import type { ResourceClient } from '../Client';
import { resourceLabel } from '../resourceLabel';
import type { AgentDependencyDto, AgentDependencyKind, ManagedDependencyDto, ManagedResource, SkillIdentity } from '../types';
import styles from './PackageEditor.module.css';

interface Props {
    agentId: string;
    client: ResourceClient;
    kind: AgentDependencyKind;
    disabled: boolean;
    readOnly: boolean;
    refreshKey: number;
    runChange: (change: () => Promise<void>) => void;
    updateLocalDependencies: (kind: AgentDependencyKind, hasLocal: boolean) => void;
    onChanged: () => void;
    onOpen: (resource: ManagedResource) => void;
}

const labels = {
    agents: { title: 'Agents', plural: 'agents', link: 'Link an agent', kind: 'agent' },
    skills: { title: 'Skills', plural: 'skills', link: 'Link a skill', kind: 'skill' },
    mcp: { title: 'MCP modules', plural: 'MCP modules', link: 'Link an MCP module', kind: 'mcp' },
} as const;

const noRemoteWarning = 'This resource is not backed up in a remote Git repository.';

function OpenDependencyButton({ name, onClick, disabled }: { name: string; onClick: () => void; disabled: boolean }) {
    return <IconButton label={`Open ${name}`} tooltip={<strong>Open package editor</strong>}
        icon={<FolderOpenOutlined />} onClick={onClick} disabled={disabled} />;
}

export const AgentDependenciesField: React.FC<Props> = ({
    agentId, client, kind, disabled, readOnly, refreshKey, runChange, updateLocalDependencies, onChanged, onOpen,
}) => {
    const { agents, setDependency } = useAgents();
    const [dependencies, setDependencies] = useState<AgentDependencyDto[] | null>(null);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    const { title, plural, link, kind: resourceKind } = labels[kind];
    const editingDisabled = disabled || readOnly;
    const labelOf = (entry: { name: string } & SkillIdentity) => {
        const { name } = entry;
        const agentName = kind === 'agents' ? agents.find(agent => agent.project === name)?.name : undefined;
        const shortName = name.startsWith(`${resourceKind}-`) ? name.slice(resourceKind.length + 1) : name;
        return agentName ?? resourceLabel(entry, shortName);
    };
    const update = useCallback((list: AgentDependencyDto[]) => {
        setError('');
        setDependencies(list);
        updateLocalDependencies(kind, list.some(entry => entry.linked && entry.local));
    }, [kind, updateLocalDependencies]);

    useEffect(() => {
        let current = true;
        void client.agentDependencies(agentId, kind).then(list => {
            if (current) update(list);
        }).catch(cause => {
            if (current) setError(`Could not load ${plural}. ${cause.message}`);
        });
        return () => { current = false; };
    }, [agentId, client, kind, plural, attempt, refreshKey, update]);

    const change = (name: string, linked: boolean, local = false) => runChange(async () => {
        setError('');
        try {
            await setDependency(agentId, kind, name, linked, local);
            onChanged();
            update(await client.agentDependencies(agentId, kind));
        } catch (cause) {
            setError(`Could not update ${labelOf(dependencies?.find(entry => entry.name === name) ?? { name })}. ${cause instanceof Error ? cause.message : cause}`);
        }
    });

    const linked = dependencies?.filter(entry => entry.linked) ?? [];
    const options = dependencies?.filter(entry => entry.available && !entry.linked)
        .map(entry => ({ value: entry.name, label: labelOf(entry) })) ?? [];
    return <section aria-label={title} className={styles.field}>
        <span className={styles.label}>{title}</span>
        {error && <Alert type="error" showIcon title={error} action={!dependencies && <Button size="small" disabled={disabled}
            onClick={() => { setError(''); setAttempt(value => value + 1); }}>Retry</Button>} />}
        {!dependencies && !error && <span role="status">Loading {plural}…</span>}
        {dependencies && <>
            {linked.length ? <table className={styles.dependencyTable} aria-label={`Linked ${plural}`}>
                <thead><tr>
                    <th scope="col">Resource</th>
                    <th scope="col">Local</th>
                    <th scope="col">Actions</th>
                </tr></thead>
                <tbody>{linked.map(entry => <tr key={entry.name}>
                    <td>{labelOf(entry)}</td>
                    <td>{entry.path ? null : entry.hasRemote
                        ? <Tooltip title={<strong>Use local repository for drafts</strong>} trigger={['hover', 'focus']}>
                            <span>
                                <Checkbox checked={entry.local} disabled={editingDisabled || (!entry.available && !entry.local)}
                                    aria-label={`Use local repository for ${labelOf(entry)}`}
                                    onChange={event => void change(entry.name, true, event.target.checked)} />
                            </span>
                        </Tooltip>
                        : <Tooltip title={<strong>No Git remote configured</strong>} trigger={['hover', 'focus']}>
                            <WarningOutlined className={styles.dependencyWarning} aria-label={noRemoteWarning} tabIndex={0} />
                        </Tooltip>}
                    </td>
                    <td><div className={styles.dependencyActions}>
                        {entry.available && <OpenDependencyButton name={labelOf(entry)} disabled={disabled}
                            onClick={() => onOpen({ ...entry, kind: resourceKind })} />}
                        <IconButton label={`Unlink ${labelOf(entry)}`} tooltip={<strong>Unlink</strong>}
                            icon={<DisconnectOutlined />} disabled={editingDisabled} onClick={() => void change(entry.name, false)} />
                    </div></td>
                </tr>)}</tbody>
            </table> : <span>No {plural} linked.</span>}
            <Select<string> size="small" aria-label={link} placeholder={`${link}…`} value={null}
                showSearch={{ optionFilterProp: 'label' }} options={options} disabled={editingDisabled}
                notFoundContent={options.length ? `No matching ${plural}` : `No ${plural} available to link`}
                onSelect={name => void change(name, true)} />
        </>}
    </section>;
};

export function ManagedPackageDependencies({ client, project, agent, disabled, onOpen }: {
    client: ResourceClient;
    project: string;
    agent: boolean;
    disabled: boolean;
    onOpen: Props['onOpen'];
}) {
    const [dependencies, setDependencies] = useState<ManagedDependencyDto[]>();
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const title = agent ? 'Other packages' : 'Managed packages';

    useEffect(() => {
        let current = true;
        void client.managedDependencies(project).then(links => {
            if (current) setDependencies(agent ? links.filter(link => !link.editable) : links);
        }).catch(cause => {
            if (current) setError(cause instanceof Error ? cause.message : String(cause));
        });
        return () => { current = false; };
    }, [agent, client, project, attempt]);

    if (agent && dependencies?.length === 0) return null;
    return <section aria-label={title} className={styles.field}>
        <span className={styles.label}>{title}</span>
        <AsyncList loading={!error && !dependencies} error={error} errorTitle="Could not read managed dependencies"
            onRetry={() => { setError(null); setAttempt(value => value + 1); }}
            empty={dependencies?.length === 0 && 'No managed packages linked.'}>
            {!!dependencies?.length && <table className={styles.dependencyTable} aria-label="Linked packages">
                <thead><tr><th scope="col">Package</th><th scope="col">Actions</th></tr></thead>
                <tbody>{dependencies.map(link => <tr key={link.name}>
                    <td>{resourceLabel(link)}</td>
                    <td><OpenDependencyButton name={resourceLabel(link)} disabled={disabled} onClick={() => onOpen(link)} /></td>
                </tr>)}</tbody>
            </table>}
        </AsyncList>
    </section>;
}
