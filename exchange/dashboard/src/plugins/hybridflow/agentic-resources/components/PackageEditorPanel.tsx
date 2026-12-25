import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BranchesOutlined, DownOutlined, ReloadOutlined, TagOutlined } from '@ant-design/icons';
import { Alert, Button, Dropdown, message, Select, Tabs, type TabsProps } from 'antd';
import { AsyncList, IconButton, InProgressFeedback, useCentralPanelTitle } from '@kiao-dashboard-core';
import { useDraftWriter } from '../../useDraftWriter';
import { useAgents } from '../Agents-ctx';
import { useResourceClient } from '../Client-ctx';
import { manifest } from '../packageFiles';
import { resourceLabel } from '../resourceLabel';
import type { ReleaseBump } from '../release';
import type { AgentDependencyKind, AgentDto, AgenticResourceDto, AgentPatchDto, ManagedResource, RepositoryOperation, ResourceKind } from '../types';
import { useAgentPackage } from '../useAgentPackage';
import { operationErrors, usePackageOperations } from '../usePackageOperations';
import { useResourceSource } from '../useResourceSource';
import { AgentDependenciesField, ManagedPackageDependencies } from './AgentDependenciesField';
import { AgentMCPDiagnostics } from './AgentMCPDiagnostics';
import { AgentPackageFields, AgentPublication } from './AgentPackageFields';
import { confirmAgentPush } from './confirmAgentPush';
import { PackageFiles } from './PackageFiles';
import { PackageInstructions } from './PackageInstructions';
import { PackageStatus } from './PackageStatus';
import { PublishButtons } from './PublishButtons';
import { PreparePublication } from './PreparePublication';
import styles from './PackageEditor.module.css';

type PackageTarget = { agent: Pick<AgentDto, 'id' | 'name'>; resource?: never }
    | { agent?: never; resource: ManagedResource | AgenticResourceDto };
type Tab = 'overview' | 'dependencies' | 'resources' | 'diagnostics';

const packageKinds: Record<ResourceKind, string> = { agent: 'Agent', skill: 'Skill', mcp: 'MCP', package: 'APM' };

interface Props {
    target: PackageTarget;
    onResourceChanged: (resource: AgenticResourceDto) => void;
    onOpenDependency: (resource: ManagedResource) => void;
}

export const PackageEditorPanel: React.FC<Props> = ({ target, onResourceChanged, onOpenDependency }) => {
    const client = useResourceClient();
    const { agents, loading, error: agentsError, reload: reloadAgents, patch, publish, pull } = useAgents();
    const agent = agents.find(one => target.agent ? one.id === target.agent.id
        : target.resource.kind === 'agent' && one.project === target.resource.name);
    const agentId = agent?.id;
    const project = agent?.project ?? target.resource?.name;
    const files = useMemo(() => client && project ? client.files(project) : null, [client, project]);
    const { versions, versionsError, readVersions, clearPackageProblem, checkingRemote, remote, readRemote } = useAgentPackage(client, agent);
    const [resource, setResource] = useState<AgenticResourceDto | undefined>(() =>
        target.resource && 'hasManifest' in target.resource ? target.resource : undefined);
    const snapshotPath = agent?.path ?? resource?.path;
    useCentralPanelTitle(`${snapshotPath ? 'View' : 'Edit'} ${agent?.name ?? resourceLabel(resource ?? target.agent ?? target.resource)}`);
    const [resourceError, setResourceError] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>(agent || target.agent || target.resource?.kind === 'agent'
        || resource?.instructionFiles?.length ? 'overview' : 'resources');
    const [selectedFile, setSelectedFile] = useState<string>();
    const [selectedVersion, setSelectedVersion] = useState('draft');
    const [checkingPublication, setCheckingPublication] = useState(!!agent);
    const [draftError, setDraftError] = useState<string | null>(null);
    const [resourceRevision, setResourceRevision] = useState(0);
    const [instructionRevision, setInstructionRevision] = useState(0);
    const [localDependencies, setLocalDependencies] = useState<Record<AgentDependencyKind, boolean>>({ agents: false, skills: false, mcp: false });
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

    // Source writes advance the same agent revision as identity edits.
    const lastSave = useRef(Promise.resolve());
    const saveInOrder = useCallback((save: () => Promise<void>) => {
        const next = lastSave.current.then(save, save);
        lastSave.current = next;
        return next;
    }, []);
    const writer = useDraftWriter<AgentPatchDto>(changes => saveInOrder(async () => {
        if (!agentId) throw new Error('The agent is unavailable.');
        await patch(agentId, changes);
        setDraftError(null);
    }), cause => setDraftError(cause instanceof Error ? cause.message : String(cause)));
    const historical = versions.find(version => version.version === selectedVersion);
    const draft = !historical && !snapshotPath;
    const latest = versions.at(-1);
    const latestVersion = latest?.version ?? agent?.published?.version;
    const publication = historical ?? latest;
    const hasManifest = !!resource?.hasManifest;
    const draftTab = tab === 'dependencies' && !agent && !hasManifest ? 'resources' : tab;
    const activeTab = historical && draftTab !== 'diagnostics' ? 'overview' : draftTab;
    const filePath = selectedFile ?? resource?.entryFile;
    const source = useResourceSource(files, activeTab === 'resources' ? filePath : undefined, refreshDraft, saveInOrder);
    const instructionFlushes = useRef(new Map<string, () => Promise<boolean>>());
    const operations = usePackageOperations(async () => {
        const results = await Promise.all([writer.flush(), source.flush(), ...Array.from(instructionFlushes.current.values(), flush => flush())]);
        return results.every(Boolean);
    });
    const { active, busy, error, run } = operations;

    if (target.agent && !agent) {
        return <AsyncList loading={loading} error={agentsError} errorTitle="Could not read the agent"
            onRetry={() => void reloadAgents()} empty="This agent is no longer in the catalogue." />;
    }

    const kind = agent ? 'agent' : resource?.kind ?? target.resource?.kind ?? 'package';
    const repository = resource?.repository || agent?.repository;
    const hasRemote = !!(agent ? remote?.hasRemote || resource?.repository : resource?.repository);
    const version = agent ? agent.version : resource?.version;
    const hasLocalDependencies = Object.values(localDependencies).some(Boolean);
    const changingManifest = activeTab === 'resources' && filePath === manifest && source.file?.content !== source.file?.saved;
    const canPublish = draft && !!version && !changingManifest && !source.saveError && (agent
        ? !checkingPublication && !agentsError && agent.hasUnpublishedChanges && !agent.draftError && !hasLocalDependencies
        : !resource?.agentDefinition);
    const canPull = draft && (agent
        ? !!remote?.hasRemote && !remote.problem && (remote.behind > 0 || !!remote.newReleaseTags)
        : hasRemote);
    const waitingForRemote = !!agent && draft && checkingRemote && !canPull;
    const draftDisabled = !!agent?.draftError || busy;
    const showGitStatus = !!agent && draft && !busy;
    const gitProblem = showGitStatus && !waitingForRemote ? remote?.problem : undefined;
    const gitStatus = !showGitStatus || gitProblem ? undefined
        : waitingForRemote ? { label: 'Checking Git…', detail: <>Looking for <strong>incoming commits</strong> and <strong>release tags</strong>.</> }
        : !remote?.hasRemote ? { label: 'No Git remote', detail: <><strong>Pull</strong> needs a configured Git remote.</> }
        : !canPull ? { label: 'No incoming Git changes', detail: <>The remote has no incoming <strong>commits</strong> or <strong>release tags</strong>.</> }
        : remote.behind === 0 ? { label: 'New release tags', detail: <>Use <strong>Pull</strong> to fetch the new release tags.</> }
        : { label: 'Incoming Git changes', detail: <>Use <strong>Pull</strong> to bring in commits and any new release tags.</> };

    const refreshWorkingTree = async () => {
        const next = await refreshDraft();
        if (activeTab === 'resources' && filePath && next && files) {
            if (await files.getFileMetadata(filePath)) await source.reload();
            else setSelectedFile(undefined);
        }
        setInstructionRevision(revision => revision + 1);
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
        if (activeTab === 'resources' && added) setSelectedFile(added);
        const next = await refreshDraft();
        if (activeTab === 'resources' && !added && removed === filePath) setSelectedFile(next?.entryFile);
    };
    const refresh = () => run('navigate', async () => {
        await Promise.all([refreshWorkingTree(), readVersions()]);
        void readRemote(true);
    });

    const resources = client && resource && files
        ? <PackageFiles key={project} client={client} files={files} resource={resource} path={filePath} select={setSelectedFile}
            revision={resourceRevision} source={source} operations={operations} onFilesChanged={onFilesChanged} />
        : <AsyncList loading={!!project && !resourceError} error={resourceError} errorTitle="Could not read package resources"
            onRetry={refresh} retrying={busy} empty="Package resources are unavailable." />;
    const instructions = activeTab === 'overview' && (client && resource && files
        ? <PackageInstructions client={client} files={files} resource={resource} operations={operations} flushes={instructionFlushes.current}
            saveInOrder={saveInOrder} onSaved={refreshDraft} onFilesChanged={onFilesChanged} reloadKey={instructionRevision} disabled={draftDisabled} />
        : <AsyncList loading={!!project && !resourceError} error={resourceError} errorTitle="Could not read package instructions"
            onRetry={refresh} retrying={busy} />);
    const tabs: NonNullable<TabsProps['items']> = [{
        key: 'overview', label: 'Overview', children: <div className={styles.overview}>
            {snapshotPath ? (agent?.published ? <AgentPublication publication={agent.published} /> : resource?.description)
                : historical ? <AgentPublication publication={historical} /> : agent
                ? <AgentPackageFields agent={agent} disabled={draftDisabled} writer={writer}>{instructions}</AgentPackageFields>
                : instructions}
            <div className={styles.packageIdentity}>
                <span className={styles.meta}>{packageKinds[kind]} · {snapshotPath || repository || 'Local Git repository'}</span>
                <span aria-label="Package ID" className={styles.id}>{agentId ?? resource?.skillName ?? resource?.name}</span>
            </div>
        </div>,
    }];
    if (draft && agentId && client) {
        tabs.push({
            key: 'dependencies', label: 'Dependencies', forceRender: true,
            children: <div className={`kiao-compact-form ${styles.dependencies}`}>
                {(['agents', 'skills', 'mcp'] as const).map(dependencyKind => <AgentDependenciesField key={dependencyKind}
                    agentId={agentId} client={client} kind={dependencyKind} disabled={busy} readOnly={!!agent.draftError} refreshKey={resourceRevision}
                    runChange={change => { void run('dependencies', change); }} updateLocalDependencies={updateLocalDependencies}
                    onChanged={() => { void refreshResource(); }} onOpen={onOpenDependency} />)}
                {activeTab === 'dependencies' && project && hasManifest &&
                    <ManagedPackageDependencies key={resourceRevision} client={client} project={project}
                        agent disabled={busy} onOpen={onOpenDependency} />}
            </div>,
        });
    } else if (!historical && client && project && hasManifest) {
        tabs.push({ key: 'dependencies', label: 'Dependencies', children: activeTab === 'dependencies' &&
            <ManagedPackageDependencies key={resourceRevision} client={client} project={project}
                agent={false} disabled={busy} onOpen={onOpenDependency} /> });
    }
    if (!historical) tabs.push({ key: 'resources', label: 'Resources', children: resources });
    if (agentId && (historical ? !!historical.commit : !agent?.draftError)) {
        tabs.push({
            key: 'diagnostics', label: 'Diagnostics',
            children: activeTab === 'diagnostics' && <AgentMCPDiagnostics agentId={agentId}
                commit={snapshotPath ? agent?.published?.commit : historical?.commit} dependencyRevision={resourceRevision} />,
        });
    }
    const visibleTab = tabs.some(item => item.key === activeTab) ? activeTab : 'resources';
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
        <div className={styles.row}>
            {snapshotPath ? <span className={styles.meta}>
                Published v{version} · <code>{(agent?.published?.commit ?? resource?.commit)?.slice(0, 12)}</code>
                {' · '}Read only. Edit <code>{snapshotPath}</code> in the source repository.
            </span> : agent ? <Select aria-label="Package version" size="small" value={selectedVersion} disabled={busy} popupMatchSelectWidth={false}
                onChange={next => { void run('navigate', () => setSelectedVersion(next)); }}
                options={[{ value: 'draft', label: latestVersion ? 'Draft' : 'Unpublished draft' },
                    ...versions.flatMap(item => item.version ? [{ value: item.version,
                        label: `Published v${item.version}${item === latest ? ' (latest)' : ''}${item.packageProblem?.recorded ? ' · Preparation failed' : ''}`,
                    }] : [])]} />
                : <span className={styles.meta}>{resource?.publishedVersion ? `Draft · Published v${resource.publishedVersion}` : 'Unpublished draft'}</span>}
            {draft && <PublishButtons version={version} disabled={busy || !canPublish} checking={checkingPublication} publishing={active?.bump}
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
        <div className={`${styles.row} ${styles.statuses}`}>
            {gitStatus && <PackageStatus icon={<BranchesOutlined aria-hidden />} label={gitStatus.label} title="Git remote">
                {gitStatus.detail}
            </PackageStatus>}
            {draft && latestVersion && <PackageStatus icon={<TagOutlined aria-hidden />} label={`Latest v${latestVersion}`} title="Latest publication">
                Use the <strong>version picker</strong> to inspect this release.
            </PackageStatus>}
            {!snapshotPath && client && publicationTarget && <PreparePublication key={publicationTarget.commit}
                client={client} publication={publication} disabled={busy} onChecked={readVersions} target={publicationTarget}
                onClear={() => clearPackageProblem(publicationTarget.commit)} />}
        </div>
        {gitProblem && <span role="status" className={styles.meta}>{gitProblem}</span>}
        {versionsError && <Alert type="error" showIcon title="Could not read published versions" description={versionsError}
            action={<Button size="small" onClick={() => void readVersions()}>Retry</Button>} />}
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
        <Tabs size="small" tabBarGutter={16} activeKey={visibleTab} items={tabs.map(item => ({ ...item, disabled: busy }))}
            onChange={key => { void run('navigate', () => setTab(key as Tab)); }} />
    </div>;
};

export type { PackageTarget };
