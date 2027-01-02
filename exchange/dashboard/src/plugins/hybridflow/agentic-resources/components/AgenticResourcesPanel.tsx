import React, { useRef, useState } from 'react';
import { Alert, Tabs, type MenuProps } from 'antd';
import { DeleteOutlined, EditOutlined, EyeOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { AsyncList, CardList, CardListItem, IconButton, useCentralStack, useConfirmation, useToolBarsOptional, message } from '@kiao-dashboard-core';
import { AGENTIC_RESOURCES_DOCUMENTATION } from '../../constants';
import type { AgentDto, ResourceKind } from '../types';
import { useResourceClient } from '../Client-ctx';
import { useAgents } from '../Agents-ctx';
import { resourceLabel } from '../resourceLabel';
import { harnessLabelOf } from './SupportedHarnessesField';
import { usePackageCatalogue } from '../usePackageCatalogue';
import { AgentCreationModal } from './AgentCreationModal';
import { PackageEditorPanel, type PackageTarget } from './PackageEditorPanel';
import styles from './AgenticResourcesPanel.module.css';

const tabs = [
    { key: 'agent', label: 'Agents' },
    { key: 'skill', label: 'Skills' },
    { key: 'mcp', label: 'MCP' },
    { key: 'package', label: 'Other packages' },
] as const;

const plurals = { agent: 'agents', skill: 'skills', mcp: 'MCP modules', package: 'other packages' };
export const DELETE_HELP = 'Delete the local clone. Tasks keep the reference for reinstalling or choosing another agent.';

interface CardProps {
    kind: ResourceKind;
    id: string;
    name: string;
    description?: string;
    details?: string;
    publishedVersion?: string;
    readOnly?: boolean;
    onEdit: () => void;
    onDelete?: () => void;
    deleteDisabled?: boolean;
    checkingDeletion?: boolean;
}

const ResourceCard: React.FC<CardProps> = ({
    kind, id, name, description, details, publishedVersion, readOnly, onEdit, onDelete, deleteDisabled, checkingDeletion,
}) => {
    const [expanded, setExpanded] = useState(false);
    const hasDetails = !!description || id !== name;
    const action = readOnly ? 'View' : 'Edit';
    const icon = readOnly ? <EyeOutlined aria-hidden /> : <EditOutlined aria-hidden />;
    const items: MenuProps['items'] = [{ key: 'edit', label: `${action} resource`, icon, disabled: checkingDeletion, onClick: onEdit }];
    if (onDelete) items.push({ key: 'delete', label: 'Delete local clone', icon: <DeleteOutlined aria-hidden />, danger: true, disabled: deleteDisabled, onClick: onDelete });

    return <CardListItem name={name} data-testid={`${kind}-card`} expanded={expanded} onToggle={hasDetails ? () => setExpanded(!expanded) : undefined}
        metadata={<>
            {details && <span data-testid={`${kind}-meta`}>{details}</span>}
            <span>{publishedVersion ? `Published v${publishedVersion}` : 'Unpublished'}</span>
        </>}
        actions={<IconButton label={`${action} ${name}`} tooltip={<strong>{action} resource</strong>} icon={icon}
            disabled={checkingDeletion} data-testid={`edit-${kind}`} onClick={onEdit} />}
        menuItems={items} menuBusyLabel={checkingDeletion ? 'Checking local clone' : undefined}>
        {description && <p data-testid={`${kind}-description-text`}>{description}</p>}
        {id !== name && <footer><code aria-label={kind === 'agent' ? 'Agent ID' : 'Package ID'}>{id}</code></footer>}
    </CardListItem>;
};

const AgenticResourcesPanel: React.FC = () => {
    const confirm = useConfirmation();
    const { push } = useCentralStack();
    const bars = useToolBarsOptional();
    const client = useResourceClient();
    const { agents, loading: agentsLoading, error: agentsError, reload: reloadAgents, remove } = useAgents();
    const [kind, setKind] = useState<ResourceKind>('agent');
    const [creating, setCreating] = useState(false);
    const isAgents = kind === 'agent';
    const { resources, reading, error: resourcesError, reload: reloadResources, update } = usePackageCatalogue(!isAgents);
    const [refreshingAgents, setRefreshingAgents] = useState(false);
    const [checkingDeletion, setCheckingDeletion] = useState<string | null>(null);
    const checking = useRef(false);

    const openPackage = (target: PackageTarget) => {
        const host = bars?.activeCentralTab() ?? undefined;
        const open = (id: string, next: PackageTarget) => push({
            id, host, documentation: AGENTIC_RESOURCES_DOCUMENTATION,
            content: <PackageEditorPanel key={next.agent ? next.agent.id : next.resource.name} target={next} onResourceChanged={update}
                onOpenDependency={resource => open(`${id}/${encodeURIComponent(resource.name)}`, { resource })} />,
        });
        open('package-editor', target);
    };
    const editAgent = (agent: AgentDto) => openPackage({ agent });
    const confirmDelete = async (agent: AgentDto) => {
        if (!client || checking.current) return;
        checking.current = true;
        setCheckingDeletion(agent.id);
        try {
            const status = await client.deletionStatus(agent.id);
            confirm({
                title: `Delete ${agent.name}?`,
                description: <div>
                    <p>{DELETE_HELP}</p>
                    {status.noRemote && <Alert type="warning" title="This repository has no remote. Its local history will be deleted." />}
                    {status.dirty && <Alert type="warning" title="This repository has uncommitted changes." />}
                    {status.unpushed && <Alert type="warning" title="This repository has local commits or tags that have not been pushed." />}
                    {status.remoteUnavailable && <Alert type="warning" title="The remote could not be checked." />}
                </div>,
                onConfirm: () => remove(agent.id, status.confirmation),
            });
        } catch (cause) { message.error(String(cause)); }
        finally {
            checking.current = false;
            setCheckingDeletion(null);
        }
    };

    const loading = isAgents ? agentsLoading : reading || !resources;
    const error = isAgents ? agentsError : resourcesError;
    const refreshing = isAgents ? agentsLoading || refreshingAgents : reading;
    const reload = async () => {
        if (refreshing) return;
        if (isAgents) {
            setRefreshingAgents(true);
            try { await reloadAgents(); }
            finally { setRefreshingAgents(false); }
        } else {
            await reloadResources();
        }
    };
    const rows = isAgents ? agents.map(agent => <ResourceCard key={agent.id} id={agent.id} name={agent.name} kind="agent"
        description={agent.description} publishedVersion={agent.published?.version}
        details={agent.harnesses.map(harnessLabelOf).join(' · ')}
        readOnly={!!agent.path} onEdit={() => editAgent(agent)} onDelete={agent.path ? undefined : () => void confirmDelete(agent)}
        deleteDisabled={checkingDeletion !== null} checkingDeletion={checkingDeletion === agent.id} />)
        : (resources ?? []).filter(resource => resource.kind === kind || (kind === 'package' && resource.kind === 'agent'
            && !agents.some(agent => agent.project === resource.name))).map(resource => <ResourceCard key={resource.name}
            id={resource.skillName ?? resource.name} name={resourceLabel(resource)} kind={kind} description={resource.description}
            publishedVersion={resource.publishedVersion} readOnly={!!resource.path} onEdit={() => openPackage({ resource })} />);

    const controls = <div className={styles.controls}>
        <IconButton label={`Refresh ${plurals[kind]}`} tooltip icon={<ReloadOutlined />}
            loading={refreshing} disabled={!client || refreshing} aria-busy={refreshing} onClick={() => void reload()} />
        {isAgents && <IconButton label="New agent" tooltip type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}
            disabled={!client} data-testid="new-agent" />}
    </div>;
    const content = !client ? <Alert type="info" showIcon title="Agentic resource manager unavailable" /> : (
        <AsyncList loading={loading && !rows.length} error={error} errorTitle={`The ${plurals[kind]} could not be read`}
            onRetry={reload} retrying={refreshing}
            empty={!rows.length && (isAgents
                ? 'Add an agent from its Git repository or create a local agent.'
                : `No ${plurals[kind]} in the store.`)}>
            <CardList label={plurals[kind]}>{rows}</CardList>
        </AsyncList>
    );

    return <div className={styles.panel} data-testid="agentic-resources-panel">
        <Tabs size="small" activeKey={kind} onChange={key => setKind(key as ResourceKind)} tabBarExtraContent={controls}
            items={tabs.map(tab => ({ ...tab, children: tab.key === kind ? content : undefined }))} />
        <AgentCreationModal open={creating} onClose={() => setCreating(false)} onCreated={editAgent} />
    </div>;
};

export default AgenticResourcesPanel;
