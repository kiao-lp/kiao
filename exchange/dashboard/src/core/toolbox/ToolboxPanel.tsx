import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconButton } from '../ui-foundation/toolbar/IconButton';
import { Alert, Button, Modal, Spin, Switch, Tag } from 'antd';
import { Tooltip } from '../ui-foundation/feedback/Tooltip';
import { InProgressFeedback } from '../ui-foundation/feedback/InProgressFeedback';
import { ArrowUpOutlined, DeleteOutlined, DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import { Toolbox, ToolboxComponent, ToolboxUpdates } from 'kiao-worker';
import { PluginCatalogueEntry } from '../extensibility/assembly';
import { useManualNavigation } from '../user-manual/manualNavigation';
import { DockerDiagnosticHelp, dockerStatusLabels } from './DockerDiagnostic';
import { TOOLBOX_PANEL_TITLE } from './panelIds';
import { HarnessConfigurationButton } from './HarnessConfigurationButton';
import { TOOLBOX_CHANGED_EVENT } from './events';
import { useToolbox, type ToolboxRequest } from './useToolbox';
import { usePlugins } from './usePlugins';
import { KindIcon } from './itemKinds';
import { matchesFilter, NO_FILTER, ToolboxFilter, ToolboxFilterValue } from './ToolboxFilter';
import styles from './Toolbox.module.css';

/** Row order: runtimes, then MCP servers. */
const KIND_ORDER: Record<ToolboxComponent['kind'], number> = { runtime: 0, mcp: 1 };
const requestLabels = {
    install: 'Starting installation…', update: 'Starting update…', uninstall: 'Starting removal…', registration: 'Saving registration…',
};

/** Runtimes, MCP servers and store plugins from their catalogues. */
export const ToolboxPanel: React.FC = () => {
    const {
        toolbox, loading, job, request, busy, error, updates, checkingUpdates, updateCheckFailed,
        refresh, install, update, uninstall, setRegistered,
    } = useToolbox();
    const plugins = usePlugins();
    const [filter, setFilter] = useState<ToolboxFilterValue>(NO_FILTER);

    const components = useMemo(() => (toolbox?.components ?? [])
        .filter(c => matchesFilter(filter, c.kind, c.title, c.role, c.id))
        .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]),
        [toolbox, filter]);
    const pluginRows = useMemo(
        () => plugins.catalogue.filter(e => matchesFilter(filter, 'plugin', e.title, e.description, e.id)),
        [plugins.catalogue, filter]);

    if (loading && !toolbox) {
        return <div className={styles.center}><Spin /></div>;
    }
    if (error && !toolbox) {
        return (
            <div className={styles.panel}>
                <Alert type="error" showIcon title="Could not load extensions and components" description={error} />
                <Button size="small" icon={<ReloadOutlined />} onClick={() => void refresh()}>Try again</Button>
            </div>
        );
    }
    if (!toolbox) return null;

    return (
        <div className={styles.panel} data-testid="toolbox-panel">
            <div className={styles.header}>
                <span className={styles.title}>{TOOLBOX_PANEL_TITLE}</span>
                <IconButton
                    label="Re-read"
                    tooltip
                    icon={<ReloadOutlined />}
                    loading={loading || checkingUpdates} disabled={loading || checkingUpdates || request !== null}
                    aria-busy={loading || checkingUpdates}
                    onClick={() => {
                        window.dispatchEvent(new Event(TOOLBOX_CHANGED_EVENT));
                        void refresh();
                    }}
                />
            </div>

            {request && <InProgressFeedback label={requestLabels[request.kind]} />}
            {error && <Alert type="error" showIcon title="Could not load extensions and components" description={error} />}
            {updateCheckFailed && <Alert type="warning" showIcon title="Could not check for harness updates. Use Re-read to try again." />}
            {!toolbox.enabled && (
                <Alert
                    type="info"
                    showIcon
                    title="This deployment installs nothing"
                    description="Set KIAO_WORKER_TOOLBOX_PATH to a directory the service may write to, and these rows become installable."
                />
            )}

            {plugins.missing.length > 0 && (
                <Alert
                    type="warning"
                    showIcon
                    title="Named, but not in this build"
                    description={`This store asks for ${plugins.missing.join(', ')}, which this Dashboard was not assembled with.`}
                />
            )}

            {plugins.error && (
                <Alert type="error" showIcon title="The choice could not be saved" description={plugins.error} />
            )}

            {plugins.dirty && !plugins.saving && (
                <div className={styles.notice} data-testid="plugins-reload-notice">
                    Saved. The page has to be reloaded for it to take effect.{' '}
                    <Button
                        size="small"
                        icon={<ReloadOutlined />}
                        onClick={() => window.location.reload()}
                        data-testid="plugins-reload"
                    >
                        Reload
                    </Button>
                </div>
            )}

            <ToolboxFilter value={filter} onChange={setFilter} />

            <div className={styles.list}>
                {components.map(component => (
                    <ComponentRow
                        key={component.id}
                        component={component}
                        toolbox={toolbox}
                        busy={busy}
                        request={request}
                        job={job?.state === 'running' ? job : null}
                        update={updates[component.id]}
                        onInstall={install}
                        onUpdate={update}
                        onUninstall={uninstall}
                        onRegister={setRegistered}
                    />
                ))}

                {pluginRows.map(entry => (
                    <PluginRow
                        key={entry.id}
                        entry={entry}
                        checked={plugins.enabled.includes(entry.id)}
                        busy={plugins.saving !== null}
                        saving={plugins.saving === entry.id}
                        onToggle={plugins.toggle}
                    />
                ))}

                {components.length === 0 && pluginRows.length === 0 && (
                    <div className={styles.empty} data-testid="toolbox-empty">Nothing here matches.</div>
                )}
            </div>

            {job && <JobLog job={job} />}
        </div>
    );
};

/** Plugin row: title, description, enable switch. */
const PluginRow: React.FC<{
    entry: PluginCatalogueEntry;
    checked: boolean;
    busy: boolean;
    saving: boolean;
    onToggle: (id: string, on: boolean) => Promise<void>;
}> = ({ entry, checked, busy, saving, onToggle }) => (
    <div className={styles.row} data-testid={`plugin-row-${entry.id}`}>
        <div className={styles.rowHead}>
            <KindIcon kind="plugin" />
            <span className={styles.rowName} title={entry.id}>{entry.title}</span>
            <Switch
                size="small"
                checked={checked}
                disabled={busy}
                loading={saving} aria-busy={saving}
                aria-label={entry.title}
                onChange={value => void onToggle(entry.id, value)}
            />
        </div>
        <div className={styles.rowRole}>{entry.description}</div>
    </div>
);

/** Catalogue row with state and install/register controls. */
const ComponentRow: React.FC<{
    component: ToolboxComponent;
    toolbox: Toolbox;
    busy: boolean;
    request: ToolboxRequest | null;
    job: Toolbox['job'] | null;
    update?: ToolboxUpdates[string];
    onInstall: (ids: string[]) => Promise<void>;
    onUpdate: (id: string) => Promise<void>;
    onUninstall: (ids: string[]) => Promise<void>;
    onRegister: (id: string, enabled: boolean) => Promise<void>;
}> = ({ component, toolbox, busy, request, job, update, onInstall, onUpdate, onUninstall, onRegister }) => {
    const [confirming, setConfirming] = useState(false);

    const titleOf = (id: string) =>
        toolbox.components.find(c => c.id === id)?.title ?? id;

    // Resolved locally so the confirmation lists dependencies before any request.
    const missing = component.missingRequires ?? [];

    const startInstall = () => {
        if (missing.length === 0) {
            void onInstall([component.id]);
            return;
        }
        setConfirming(true);
    };

    // The service refuses to register unresponsive MCP servers until they are repaired.
    const broken = component.state === 'missing' || component.state === 'unresponsive';
    const dockerStatus = component.dockerStatus;
    const canInstall = toolbox.enabled && (!dockerStatus || dockerStatus === 'client-missing')
        && (component.canInstall ?? (component.state === 'available' || broken
        || (component.state === 'installed' && component.channel === 'ffmpeg-release')));
    const canUpdate = canInstall && component.state === 'installed';
    const canUninstall = toolbox.enabled
        && (component.state === 'installed' || component.state === 'unresponsive')
        && component.channel !== 'bundled' && component.channel !== 'remote';
    const jobAction = request && request.kind !== 'registration' && request.ids.includes(component.id) ? request.kind
        : job?.ids.includes(component.id) ? job.op : undefined;
    const registering = request?.kind === 'registration' && request.id === component.id;
    const harness = component.harness;
    const isHarness = Boolean(harness);
    const present = component.state === 'installed' || component.state === 'present';
    const updateVersion = toolbox.enabled && present ? update?.version : undefined;
    const updating = jobAction === 'update';
    const canRegister = isHarness ? present || Boolean(component.channel) : component.kind === 'mcp' && present;

    return (
        <div className={styles.row} data-testid={`toolbox-row-${component.id}`}>
            <div className={isHarness ? `${styles.rowHead} ${styles.harnessRowHead}` : styles.rowHead}>
                <KindIcon kind={component.kind} />
                <span className={styles.rowName} title={component.id}>{component.title}</span>
                <StateTag component={component} />
                {canRegister && (
                    <Tooltip title={harnessSwitchTitle(isHarness, component.registered)}>
                        <Switch
                            size="small"
                            checked={component.registered}
                            aria-label={`Enable ${component.title}`}
                            disabled={busy}
                            loading={registering} aria-busy={registering}
                            onChange={value => void onRegister(component.id, value)}
                        />
                    </Tooltip>
                )}
                {harness && canRegister && component.registered && (
                    <HarnessConfigurationButton harness={harness} />
                )}
                {(updateVersion || updating) && (
                    <IconButton
                        label={`Update ${component.title}`}
                        tooltip
                        type="default"
                        icon={<ArrowUpOutlined />}
                        disabled={busy} loading={updating} aria-busy={updating}
                        onClick={() => void onUpdate(component.id)}
                    />
                )}
                {canInstall && (
                    <IconButton
                        label={canUpdate ? 'Update' : broken ? 'Install it again' : 'Install'}
                        icon={<DownloadOutlined />}
                        disabled={busy} loading={jobAction === 'install'} aria-busy={jobAction === 'install'} onClick={startInstall}
                    />
                )}
                {canUninstall && (
                    <IconButton
                        label="Uninstall"
                        danger
                        icon={<DeleteOutlined />}
                        disabled={busy} loading={jobAction === 'uninstall'} aria-busy={jobAction === 'uninstall'}
                        onClick={() => void onUninstall([component.id])}
                    />
                )}
            </div>

            <div className={styles.rowRole}>{component.role}</div>

            <div className={component.runtime ? `${styles.rowMeta} ${styles.runtimeMeta}` : styles.rowMeta}>
                {component.runtime
                    ? <RuntimeMeta runtime={component.runtime} isDockerClient={Boolean(dockerStatus)} />
                    : dockerStatus && present ? <span>Client available</span>
                    : component.channel && <span>{component.channel}</span>}
                {component.version && <span>{component.dockerStatus ? 'Engine ' : ''}{component.version}</span>}
                {component.tools ? (
                    <span>{component.tools} tools · {Math.round((component.toolBytes ?? 0) / 1024)} kB per request</span>
                ) : null}
            </div>

            {dockerStatus
                ? <div className={styles.dockerReason}><DockerDiagnosticHelp component={component} canInstall={canInstall} /></div>
                : component.reason && <div className={styles.rowReason}>{component.reason}</div>}
            {(!dockerStatus || dockerStatus === 'ready') && <RuntimeUpdateGuide component={component} />}
            {updateVersion && <div className={styles.rowUpdate}>Version {updateVersion} available</div>}
            {present && update?.checkFailed && (
                <div className={styles.rowReason} role="status">Could not check for an update. Use Re-read to try again.</div>
            )}

            <Modal
                open={confirming}
                title={`Install ${component.title}`}
                okText="Install"
                okButtonProps={{ disabled: busy }}
                onOk={() => { if (!busy) { setConfirming(false); void onInstall([component.id]); } }}
                onCancel={() => setConfirming(false)}
            >
                <p>
                    {component.title} needs {missing.map(titleOf).join(', ')}, which
                    {missing.length === 1 ? ' is' : ' are'} not installed yet.
                    Install {missing.length === 1 ? 'it' : 'them'} too?
                </p>
            </Modal>
        </div>
    );
};

const runtimeOriginLabels = {
    image: 'In the KIAO image',
    toolbox: 'Managed by Toolbox',
    system: 'System package',
    external: 'External installation',
    renderer: 'Separate PlantUML service',
};

const RuntimeMeta: React.FC<{
    runtime: NonNullable<ToolboxComponent['runtime']>;
    isDockerClient: boolean;
}> = ({ runtime, isDockerClient }) => {
    const origin = runtimeOriginLabels[runtime.origin];
    const label = isDockerClient ? `Client · ${origin}` : origin;
    return (
        <>
            {runtime.path ? (
                <Tooltip title={<><strong>Executable</strong>{' '}<code>{runtime.path}</code></>} trigger={['hover', 'focus']}>
                    <span tabIndex={0}>{label}</span>
                </Tooltip>
            ) : <span>{label}</span>}
            {runtime.package && <span>{runtime.package}</span>}
        </>
    );
};

const ImageUpdateGuide: React.FC = () => {
    const { target, state } = useManualNavigation();
    return <Link className={styles.rowAction} to={target('deep-dive/kiao-docker.md#update-an-existing-container')} state={state}>
        How to update the image
    </Link>;
};

const RuntimeUpdateGuide: React.FC<{ component: ToolboxComponent }> = ({ component }) => (
    <>
        {!!component.dockerStatus && component.version && <div className={styles.rowMaintenance}>Update Docker Engine on its host.</div>}
        {component.runtime?.origin === 'image' && <ImageUpdateGuide />}
        {component.runtime?.origin === 'system' && <div className={styles.rowMaintenance}>Update with the system package manager.</div>}
        {component.runtime?.origin === 'external' && <div className={styles.rowMaintenance}>Update with the installer that supplied this runtime.</div>}
        {component.runtime?.origin === 'renderer' && <div className={styles.rowMaintenance}>Update Graphviz in the PlantUML service's deployment.</div>}
        {component.runtime?.origin === 'toolbox' && component.channel === 'pi-release' &&
            <div className={styles.rowMaintenance}>The catalogue selects the supported Pi release.</div>}
        {component.runtime?.origin === 'toolbox' && component.channel === 'system' && !component.canInstall &&
            <div className={styles.rowMaintenance}>Update this package with the system package manager.</div>}
    </>
);

/** Switch tooltip; wording differs for harnesses and servers. */
const harnessSwitchTitle = (isHarness: boolean, registered: boolean): string => {
    if (isHarness) return registered ? 'Harness enabled' : 'Harness disabled';
    return registered ? 'Handed to every turn' : 'Not handed to turns';
};

/** The badge that says where a row stands, and nothing more than that. */
const StateTag: React.FC<{ component: ToolboxComponent }> = ({ component }) => {
    if (component.dockerStatus) {
        return <Tag color={component.dockerStatus === 'ready' ? 'green' : 'orange'}>{dockerStatusLabels[component.dockerStatus]}</Tag>;
    }
    if (component.runtime?.origin === 'renderer') return null;
    switch (component.state) {
        case 'installed':
            return <Tag color="green">installed</Tag>;
        case 'present':
            return component.runtime ? null : <Tag color="blue">on this machine</Tag>;
        case 'available':
            return null;
        case 'blocked':
            return <Tag color="orange">blocked</Tag>;
        case 'missing':
            return <Tag color="red">missing</Tag>;
        // Installed and dead. Said in the row rather than only in the job log, because the log
        // belongs to one install and this is the state the row is in from then on.
        case 'unresponsive':
            return <Tag color="red">does not answer</Tag>;
        case 'unavailable':
        default:
            return <Tag>not here</Tag>;
    }
};

/** The install, as it runs: what it is doing, and everything the tools have said so far. */
const jobLabels = { install: 'Installing', update: 'Updating', uninstall: 'Removing' };

const JobLog: React.FC<{ job: NonNullable<Toolbox['job']> }> = ({ job }) => (
    <>
        <div className={styles.logHead} role="status">
            {job.state === 'running' && <Spin size="small" />}
            <span>
                {jobLabels[job.op]} {job.ids.join(', ')}
                {job.state === 'done' && ' — done'}
                {job.state === 'failed' && ' — failed'}
            </span>
        </div>
        {job.error && (job.op === 'update'
            ? <Alert type="error" showIcon title="The update failed" description={job.error} />
            : <Alert type="error" showIcon title={job.error} />)}
        <pre className={styles.log} data-testid="toolbox-job-log">{job.log}</pre>
    </>
);
