import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DownOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Dropdown, message, Select, Tabs, type TabsProps } from 'antd';
import { AsyncList, IconButton, InProgressFeedback, useCentralPanelTitle } from '@kiao-dashboard-core';
import { useDraftWriter } from '../../useDraftWriter';
import { useAgents } from '../Agents-ctx';
import { useResourceClient } from '../Client-ctx';
import { defaultFile, manifest } from '../packageFiles';
import type { ReleaseBump } from '../release';
import type { AgentDependencyKind, AgentDto, AgenticResourceDto, AgentPatchDto, RepositoryOperation, ResourceKind } from '../types';
import { useAgentPackage } from '../useAgentPackage';
import { operationErrors, usePackageOperations } from '../usePackageOperations';
import { useResourceSource } from '../useResourceSource';
import { AgentDependenciesField } from './AgentDependenciesField';
import { AgentMCPDiagnostics } from './AgentMCPDiagnostics';
import { AgentPackageFields, AgentPublication } from './AgentPackageFields';
import { confirmAgentPush } from './confirmAgentPush';
import { PackageFiles } from './PackageFiles';
import { PublishButtons } from './PublishButtons';
import { PreparePublication } from './PreparePublication';
import styles from './PackageEditor.module.css';

type PackageTarget = { agent: Pick<AgentDto, 'id' | 'name'>; resource?: never } | { agent?: never; resource: AgenticResourceDto };
type Tab = 'overview' | 'resources' | 'dependencies' | 'diagnostics';

const packageKinds: Record<ResourceKind, string> = { agent: 'Agent', skill: 'Skill', mcp: 'MCP', package: 'APM' };

interface Props {
    target: PackageTarget;
    onResourceChanged: (resource: AgenticResourceDto) => void;
}

export const PackageEditorPanel: React.FC<Props> = ({ target, onResourceChanged }) => {
    const client = useResourceClient();
    const { agents, loading, error: agentsError, reload: reloadAgents, patch, publish, pull } = useAgents();
    const agent = agents.find(one => target.agent ? one.id === target.agent.id
        : target.resource.kind === 'agent' && one.project === target.resource.name);
    const agentId = agent?.id;
    const project = agent?.project ?? target.resource?.name;
    const { versions, versionsError, readVersions, clearPackageProblem, checkingRemote, remote, readRemote } = useAgentPackage(client, agent);
    const [resource, setResource] = useState(target.resource);
    useCentralPanelTitle(`Edit ${agent?.name ?? resource?.name ?? (target.agent ?? target.resource).name}`);
    const [resourceError, setResourceError] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>(target.agent ? 'overview' : 'resources');
    const [selectedFile, setSelectedFile] = useState<string>();
    const [selectedVersion, setSelectedVersion] = useState('draft');
    const [checkingPublication, setCheckingPublication] = useState(!!target.agent);
    const [draftError, setDraftError] = useState<string | null>(null);
    const [resourceRevision, setResourceRevision] = useState(0);
    const [localDependencies, setLocalDependencies] = useState({ skills: false, mcp: false });
    const updateLocalDependencies = useCallback((kind: AgentDependencyKind, hasLocal: boolean) => {
        setLocalDependencies(current => current[kind] === hasLocal ? current : { ...current, [kind]: hasLocal });
    }, []);

    const latestRead = useRef(0);
    const refreshResource = useCallback(async () => {
        if (!client || !project) return;
        const read = ++latestRead.current;
        try {
            const next = await client.agenticResource(project);
            if (read === latestRead.current) {
                setResource(next);
                setResourceError(null);
                onResourceChanged(next);
            }
            return next;
        } catch (cause) {
            if (read === latestRead.current) setResourceError(cause instanceof Error ? cause.message : String(cause));
        }
    }, [client, project, onResourceChanged]);
    useEffect(() => {
        void refreshResource();
        return () => { latestRead.current++; };
    }, [refreshResource]);
    useEffect(() => {
        if (!agentId) return;
        let current = true;
        void reloadAgents().then(() => { if (current) setCheckingPublication(false); });
        return () => { current = false; };
    }, [agentId, reloadAgents]);

    const refreshDraft = async () => {
        const [next] = await Promise.all([refreshResource(), agentId ? reloadAgents(true) : undefined]);
        setResourceRevision(revision => revision + 1);
        return next;
    };

    const writer = useDraftWriter<AgentPatchDto>(async changes => {
        if (!agentId) throw new Error('The agent is unavailable.');
        await patch(agentId, changes);
        setDraftError(null);
    }, cause => setDraftError(cause instanceof Error ? cause.message : String(cause)));
    const historical = versions.find(version => version.version === selectedVersion);
    const draft = !historical;
    const latest = versions.at(-1);
    const latestVersion = latest?.version ?? agent?.published?.version;
    const publication = historical ?? latest;
    const activeTab = !draft && tab !== 'diagnostics' ? 'overview' : tab;
    const filePath = resource && (selectedFile && resource.files.includes(selectedFile) ? selectedFile : defaultFile(resource));
    const source = useResourceSource(client, project, activeTab === 'resources' ? filePath : undefined, refreshDraft);
    const operations = usePackageOperations(async () => await writer.flush() && await source.flush());
    const { active, busy, error, run } = operations;

    if (target.agent && !agent) {
        return <AsyncList loading={loading} error={agentsError} errorTitle="Could not read the agent"
            onRetry={() => void reloadAgents()} empty="This agent is no longer in the catalogue." />;
    }

    const kind = agent ? 'agent' : resource?.kind ?? 'package';
    const repository = resource?.repository || agent?.repository;
    const hasRemote = !!(agent ? remote?.hasRemote || resource?.repository : resource?.repository);
    const version = agent ? agent.version : resource?.version;
    const hasLocalDependencies = localDependencies.skills || localDependencies.mcp;
    const changingManifest = activeTab === 'resources' && filePath === manifest && source.file?.content !== source.file?.saved;
    const canPublish = draft && !!version && !changingManifest && !source.saveError && (agent
        ? !checkingPublication && !agentsError && agent.hasUnpublishedChanges && !agent.draftError && !hasLocalDependencies
        : !resource?.agentDefinition);
    const canPull = draft && (agent
        ? !!remote?.hasRemote && !remote.problem && (remote.behind > 0 || !!remote.newReleaseTags)
        : hasRemote);
    const waitingForRemote = !!agent && draft && checkingRemote && !canPull;
    const draftDisabled = !!agent?.draftError || busy;
    const pullStatus = agent && draft && !busy && (waitingForRemote ? 'Checking Git remote…'
        : remote?.problem ?? (!remote?.hasRemote ? 'No Git remote configured.'
            : !canPull ? 'Git has no incoming commits or release tags.'
                : remote.behind === 0 ? 'New release tags are available to pull.' : undefined));

    const refreshWorkingTree = async () => {
        const next = await refreshDraft();
        if (activeTab === 'resources' && filePath && next?.files.includes(filePath)) await source.reload();
    };
    const operate = async (operation: RepositoryOperation, bump?: ReleaseBump) => {
        try {
            if (agentId && operation === 'publish' && bump) {
                await confirmAgentPush(confirmation => publish(agentId, bump, confirmation));
            } else if (agentId && operation === 'pull') {
                await pull(agentId);
            } else if (client && project) {
                await confirmAgentPush(confirmation => client.resourceOperation(project, operation, { confirmation, bump }));
                if (operation === 'install') message.success('Draft dependencies installed from apm.yml.');
            }
        } finally {
            await refreshWorkingTree();
            if (agentId && (operation === 'publish' || operation === 'pull')) await readVersions();
            if (operation !== 'install') void readRemote(true);
        }
    };
    const onFilesChanged = async (removed?: string, added?: string) => {
        setResource(current => current && {
            ...current, files: [...current.files.filter(path => path !== removed), ...(added ? [added] : [])].sort(),
        });
        setSelectedFile(added);
        await refreshDraft();
    };
    const refresh = () => run('navigate', async () => {
        await Promise.all([refreshWorkingTree(), readVersions()]);
        void readRemote(true);
    });

    const resources = client && resource
        ? <PackageFiles client={client} resource={resource} path={filePath} select={setSelectedFile}
            source={source} operations={operations} onFilesChanged={onFilesChanged} />
        : <AsyncList loading={!!project && !resourceError} error={resourceError} errorTitle="Could not read package resources"
            onRetry={refresh} retrying={busy} empty="Package resources are unavailable." />;
    const tabs: NonNullable<TabsProps['items']> = [];
    if (agent) {
        tabs.push({ key: 'overview', label: 'Overview', children: historical
            ? <AgentPublication publication={historical} />
            : <AgentPackageFields agent={agent} disabled={draftDisabled} writer={writer} /> });
    }
    if (draft) tabs.push({ key: 'resources', label: 'Resources', children: resources });
    if (draft && agentId && client) {
        tabs.push({
            key: 'dependencies', label: 'Dependencies', forceRender: true,
            children: <div className={styles.dependencies}>
                {(['skills', 'mcp'] as const).map(dependencyKind => <AgentDependenciesField key={dependencyKind}
                    agentId={agentId} client={client} kind={dependencyKind} disabled={draftDisabled} refreshKey={resourceRevision}
                    runChange={change => { void run('dependencies', change); }} updateLocalDependencies={updateLocalDependencies}
                    onChanged={() => { void refreshResource(); }} />)}
            </div>,
        });
    }
    if (agentId && (historical ? !!historical.commit : !agent?.draftError)) {
        tabs.push({
            key: 'diagnostics', label: 'Diagnostics',
            children: activeTab === 'diagnostics' && <AgentMCPDiagnostics agentId={agentId}
                commit={historical?.commit} dependencyRevision={resourceRevision} />,
        });
    }
    const visibleTab = tabs.some(item => item.key === activeTab) ? activeTab : 'overview';
    const publicationTarget = publication?.commit ? {
        agentId: publication.agentId,
        commit: publication.commit,
        label: `${publication.name} ${publication.tag || (publication.version ? `v${publication.version}` : publication.commit.slice(0, 12))}`,
    } : undefined;

    return <div className={styles.editor} data-testid="package-editor" onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            if (!busy) void operations.flush();
        }
    }}>
        <span className={styles.meta}>{packageKinds[kind]} · {repository || 'Local Git repository'}</span>
        <div className={styles.row}>
            {agent ? <Select aria-label="Package version" size="small" value={selectedVersion} disabled={busy} popupMatchSelectWidth={false}
                onChange={next => { void run('navigate', () => setSelectedVersion(next)); }}
                options={[{ value: 'draft', label: latestVersion ? 'Draft' : 'Unpublished draft' },
                    ...versions.flatMap(item => item.version ? [{ value: item.version,
                        label: `Published v${item.version}${item === latest ? ' (latest)' : ''}${item.packageProblem?.recorded ? ' · Preparation failed' : ''}`,
                    }] : [])]} />
                : <span className={styles.meta}>{resource?.publishedVersion ? `Draft · Published v${resource.publishedVersion}` : 'Unpublished draft'}</span>}
            {draft && <PublishButtons version={version} disabled={busy || !canPublish} publishing={active?.bump}
                onPublish={bump => { void run('publish', () => operate('publish', bump), bump); }} />}
            {draft && <Button size="small" loading={waitingForRemote || active?.operation === 'pull'}
                disabled={busy || waitingForRemote || !canPull} aria-label="Pull" aria-busy={waitingForRemote || active?.operation === 'pull'}
                onClick={() => void run('pull', () => operate('pull'))}>Pull</Button>}
            {draft && project && <Dropdown trigger={['click']} disabled={busy} menu={{ items: [
                { key: 'install', label: 'Install draft dependencies', title: 'Resolve apm.yml in the editable working tree. Tasks use a published package.' },
                { key: 'push', label: 'Git push', disabled: !hasRemote },
            ], onClick: ({ key }) => { if (key === 'install' || key === 'push') void run(key, () => operate(key)); } }}>
                <Button size="small" disabled={busy} loading={active?.operation === 'install' || active?.operation === 'push'}>
                    Repository <DownOutlined aria-hidden="true" />
                </Button>
            </Dropdown>}
            {draft && <IconButton label="Refresh package" tooltip icon={<ReloadOutlined />} disabled={busy}
                onClick={() => void refresh()} />}
        </div>
        {pullStatus && <span role="status" className={styles.meta}>{pullStatus}</span>}
        {draft && latestVersion && <div className={styles.publication}>
            <strong>Latest publication v{latestVersion}</strong>
            <span className={styles.meta}>New conversations use this version by default. Workers install versions on demand.
                {' '}Each conversation’s Details shows the version it uses.</span>
        </div>}
        {versionsError && <Alert type="error" showIcon title="Could not read published versions" description={versionsError}
            action={<Button size="small" onClick={() => void readVersions()}>Retry</Button>} />}
        {client && publicationTarget && <PreparePublication key={publicationTarget.commit}
            client={client} publication={publication} disabled={busy} onChecked={readVersions} target={publicationTarget}
            onClear={() => clearPackageProblem(publicationTarget.commit)} />}
        {draft && agent && checkingPublication && <InProgressFeedback label="Checking for publishable changes…" />}
        {draft && hasLocalDependencies && <span role="status">Turn off Local for all checked dependencies before publishing.</span>}
        {draft && !version && <span role="status" className={styles.meta}>Set a major.minor.patch version in apm.yml to publish.</span>}
        {active?.operation === 'dependencies' && <InProgressFeedback label="Updating agent dependencies…" />}
        {active?.operation === 'install' && <InProgressFeedback label="Installing dependencies from the draft’s apm.yml…" />}
        {active?.operation === 'push' && <InProgressFeedback label="Pushing to Git…" />}
        {error && <Alert type="error" showIcon title={operationErrors[error.operation]} description={error.detail}
            closable={{ onClose: operations.dismissError }} />}
        {draftError && <Alert type="error" showIcon title="Could not save agent settings" description={draftError}
            closable={{ onClose: () => setDraftError(null) }} />}
        {draft && agent?.draftError && <Alert type="error" showIcon title="Repair the APM source in Resources" description={agent.draftError}
            action={project && activeTab !== 'resources' && <Button size="small" disabled={busy}
                onClick={() => void run('navigate', () => {
                    setSelectedFile(agent.version ? resource?.agentDefinition : manifest);
                    setTab('resources');
                })}>
                Open resources
            </Button>} />}
        {draft && resource && resourceError && <Alert type="error" showIcon title="Could not refresh the package" description={resourceError} />}
        {agent ? <Tabs size="small" tabBarGutter={16} activeKey={visibleTab} items={tabs.map(item => ({ ...item, disabled: busy }))}
            onChange={key => { void run('navigate', () => setTab(key as Tab)); }} /> : resources}
        <span aria-label="Package ID" className={styles.id}>{agentId ?? resource?.name}</span>
    </div>;
};

export type { PackageTarget };
