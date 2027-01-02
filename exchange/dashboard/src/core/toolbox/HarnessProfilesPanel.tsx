import React, { useRef, useState } from 'react';
import { Alert, Button, Checkbox, ConfigProvider, Input, Select, Spin, Tabs, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { HarnessProfile, HarnessProfileConnection, HarnessProfileConnectionDiagnostic, HarnessProfileModelOption } from 'kiao-worker';
import { useToolsMenu } from '../dashboard-ui/application-controls/ToolsMenu-ctx';
import { toolboxMenuItem } from './menuItems';
import { TOOLBOX_CHANGED_EVENT } from './events';
import { CardList } from '../ui-foundation/layout/CardList';
import { ProfileConnectionEditor } from './ProfileConnectionEditor';
import { ProfileControl } from './ProfileControl';
import { HarnessRetrySetting } from './HarnessRetrySetting';
import { TOOLBOX_PANEL_TITLE } from './panelIds';
import { PrivateKeysPanel } from './PrivateKeysPanel';
import { useHarnessProfiles } from './useHarnessProfiles';
import { endpointProblem, errorText, modelChoices, replaceConnections } from './profileEditing';
import styles from './HarnessProfiles.module.css';

const piRelease = { version: '1.7.0', protocol: 'pi-rpc-1.7' };

type Diagnostic = { type: 'success' | 'warning' | 'error'; message: string; details?: string; connectionStatus?: HarnessProfileConnectionDiagnostic['status']; models?: HarnessProfileModelOption[] };

export const HarnessProfilesPanel: React.FC = () => (
    <div data-testid="harness-profiles-panel" className={styles.panel}>
        <HarnessRetrySetting harness="pi" />
        <PiProfiles />
    </div>
);

const PiProfiles: React.FC = () => {
    const { client, state, doc, secrets, error, saveError, saveState, change, flush, refresh } = useHarnessProfiles();
    const tools = useToolsMenu();
    const [selection, setSelection] = useState('');
    const [expanded, setExpanded] = useState<{ connection: number; model?: number }>();
    const addConnection = useRef<HTMLButtonElement>(null);
    const [tab, setTab] = useState('profiles');
    const [keyTarget, setKeyTarget] = useState<{ profile: string; connection: number; suggestedId: string } | null>(null);
    const [diagnostic, setDiagnostic] = useState<Diagnostic | null>(null);
    const [checkedModels, setCheckedModels] = useState<HarnessProfileModelOption[]>([]);
    const [checking, setChecking] = useState('');
    const [keysBusy, setKeysBusy] = useState(false);
    const [external, setExternal] = useState({ id: '', path: '' });

    if (!doc || !state) return <div>{error ? <Alert type="error" title={error} /> : <div className={styles.row}><Spin /><span>Loading Pi configuration…</span></div>}</div>;
    const selected = selection || doc.profiles[0]?.id || '';
    const profile = doc.profiles.find(one => one.id === selected);
    const offer = state.profiles.find(one => one.id === selected);
    const update = (patch: Partial<HarnessProfile>) => {
        if (profile) {
            setDiagnostic(null);
            if (patch.connections || patch.installationId) setCheckedModels([]);
            change({ ...doc, profiles: doc.profiles.map(one => one.id === selected ? { ...one, ...patch } : one) });
        }
    };
    const updateConnection = (index: number, connection: HarnessProfileConnection) => {
        if (!profile) return;
        const previous = profile.connections[index];
        const chosen = previous.models.findIndex(model => `${previous.provider}/${model.id}` === profile.defaultModel);
        const next = replaceConnections(profile, profile.connections.map((one, at) => at === index ? connection : one));
        if (chosen >= 0 && previous.models.length === connection.models.length && connection.models[chosen]?.id.trim()) {
            next.defaultModel = `${connection.provider}/${connection.models[chosen].id}`;
        }
        update(next);
    };
    const selectProfile = (id: string) => {
        setSelection(id);
        setExpanded(undefined);
        setDiagnostic(null);
        setCheckedModels([]);
    };
    const choices = profile ? modelChoices(profile) : [];
    const checkedDefault = checkedModels.find(model => model.value === profile?.defaultModel);
    const keysWithDraftUses = secrets.map(secret => ({ ...secret, usedBy: doc.profiles.flatMap(one => one.connections
        .filter(connection => connection.secretRef === secret.reference)
        .map(connection => ({ profileId: one.id, profileName: one.name, provider: connection.provider }))) }));

    const check = async (api: boolean) => {
        if (!profile) return;
        setChecking(api ? 'api' : 'models'); setDiagnostic(null);
        try {
            if (!await flush()) { setDiagnostic({ type: 'warning', message: 'Your changes could not be saved. Fix the fields indicated above and try again.' }); return; }
            if (!choices.length) { setDiagnostic({ type: 'warning', message: 'No models are configured. Add a model ID to a connection, then check again.' }); return; }
            const endpoint = profile.connections.map(endpointProblem).find(Boolean);
            if (endpoint) { setDiagnostic({ type: 'warning', message: endpoint }); return; }
            if (api) {
                const result = await client.checkHarnessProfileConnection(selected, profile.defaultModel ?? '');
                setDiagnostic(result.status === 'ready'
                    ? { type: 'success', message: `API connection succeeded for ${profile.defaultModel}. The endpoint and API key accepted the test request.` }
                    : { type: result.status === 'configuration_error' ? 'warning' : 'error', message: result.message || 'The connection test could not complete.', details: result.details, connectionStatus: result.status });
            } else {
                const result = await client.diagnoseHarnessProfile(selected);
                setCheckedModels(result.models);
                setDiagnostic(result.models.length
                    ? { type: 'success', message: `${result.models.length} configured model${result.models.length === 1 ? '' : 's'} recognised by Pi. API access has not been tested.`, models: result.models }
                    : { type: 'warning', message: 'Pi did not recognise any configured model. Check the connection, model IDs and API key.' });
            }
            window.dispatchEvent(new Event(TOOLBOX_CHANGED_EVENT));
        } catch (cause) { setDiagnostic({ type: 'error', message: errorText(cause) }); }
        finally { setChecking(''); }
    };

    return <>
        {error && <Alert type="error" showIcon title={error} />}
        <ConfigProvider componentDisabled={!!checking}>
        <Tabs activeKey={tab} onChange={next => { if (checking || keysBusy) return; setTab(next); if (next !== 'keys') setKeyTarget(null); }} destroyOnHidden items={[
            { key: 'profiles', label: 'Profiles', disabled: keysBusy, children: <div className="kiao-compact-form kiao-list-item-groups">
                <div className="kiao-form-stack" role="group" aria-label="Profile settings">
                    <div className={`kiao-form-row ${styles.controlRow}`}>
                        <ProfileControl label="Execution profile">
                            <Select size="small" aria-label="Execution profile" placeholder="Select a profile" value={selected || undefined}
                                options={doc.profiles.map(one => ({ value: one.id, label: one.name, title: '' }))} onChange={selectProfile} />
                        </ProfileControl>
                        <Button size="small" type="text" icon={<PlusOutlined aria-hidden />} onClick={() => {
                            const id = `pi-${crypto.randomUUID()}`;
                            change({ ...doc, defaultPiProfileId: doc.defaultPiProfileId || id, profiles: [...doc.profiles, { id, name: `Pi profile ${doc.profiles.length + 1}`, revision: 0, installationId: state.availableInstallations[0]?.id ?? '', connections: [], mcpServers: null }] });
                            selectProfile(id);
                        }}>New profile</Button>
                    </div>
                    {profile && <>
                        <div className={`kiao-form-row ${styles.compactFields}`}>
                            <ProfileControl label="Profile name" required>
                                <Input size="small" aria-label="Profile name" placeholder="Profile name" value={profile.name} required
                                    onChange={event => update({ name: event.target.value })} />
                            </ProfileControl>
                            <ProfileControl label="Pi installation">
                                <Select size="small" aria-label="Pi installation" placeholder="Pi installation" value={profile.installationId || undefined}
                                    options={state.availableInstallations.map(one => ({ value: one.id, label: `Pi ${one.version} · ${one.id}`, title: '' }))}
                                    onChange={installationId => update({ installationId })} />
                            </ProfileControl>
                        </div>
                        {!state.availableInstallations.length && (
                            <Alert
                                type="info"
                                showIcon
                                title="Install Pi to use this profile"
                                action={tools?.openPanel ? (
                                    <Button onClick={() => tools.openPanel?.({ ...toolboxMenuItem.panel, id: toolboxMenuItem.id })}>
                                        Open {TOOLBOX_PANEL_TITLE}
                                    </Button>
                                ) : undefined}
                                description={`Install Pi in ${TOOLBOX_PANEL_TITLE}, or declare an external installation in Advanced.`}
                            />
                        )}
                        <div className="kiao-form-row">
                            <ProfileControl label="Default Pi profile" help={<>Use this profile for <strong>new Pi conversations</strong>.</>}>
                                <Checkbox aria-label="Use this profile for new Pi conversations" checked={doc.defaultPiProfileId === selected}
                                    onChange={event => change({ ...doc, defaultPiProfileId: event.target.checked ? selected : '' })} />
                            </ProfileControl>
                            {saveState === 'saved' && offer && <Tag color={offer.status === 'ready' ? 'green' : 'orange'}>{({ ready: 'Configured', incomplete: 'Setup incomplete', installation_missing: 'Pi unavailable', auth_required: 'API key needed', model_unavailable: 'Model unavailable' })[offer.status]}</Tag>}
                            <span className={styles.hint} aria-live="polite">{saveState === 'saved' ? 'Changes saved automatically' : saveState === 'saving' ? 'Saving…' : saveState === 'pending' ? 'Changes waiting to save…' : ''}</span>
                            <Button size="small" disabled={saveState === 'saved' || saveState === 'saving' || !!checking} onClick={() => void flush()}>Save changes</Button>
                            <Button size="small" danger disabled={!!checking} onClick={() => {
                                const profiles = doc.profiles.filter(one => one.id !== selected);
                                change({ ...doc, profiles, defaultPiProfileId: doc.defaultPiProfileId === selected ? '' : doc.defaultPiProfileId });
                                selectProfile(profiles[0]?.id ?? '');
                            }}>Remove profile</Button>
                        </div>
                    </>}
                    {saveError && <Alert type="warning" showIcon title="Changes not saved" description={saveError} />}
                </div>
                {profile && <>
                    <div className="kiao-form-stack">
                        {!!profile.connections.length && <CardList label="Connections">
                            {profile.connections.map((connection, index) => <ProfileConnectionEditor key={`${selected}-${index}`} connection={connection} index={index} defaultModel={profile.defaultModel}
                                expanded={expanded?.connection === index} expandedModel={expanded?.connection === index ? expanded.model : undefined}
                                onToggle={() => setExpanded(expanded?.connection === index ? undefined : { connection: index })}
                                onExpandModel={model => setExpanded({ connection: index, model })}
                                secrets={secrets} disabled={!!checking} secretConfigured={connection.secretRef?.startsWith('private:')
                                    ? secrets.some(secret => secret.reference === connection.secretRef)
                                    : !!offer?.secretStates[connection.provider] && offer.connections.some(one => one.provider === connection.provider && one.secretRef === connection.secretRef)}
                                onChange={next => updateConnection(index, next)} onDefault={defaultModel => update({ defaultModel, defaultEffort: '' })}
                                onRemove={() => {
                                    update(replaceConnections(profile, profile.connections.filter((_, at) => at !== index)));
                                    if (expanded?.connection === index) setExpanded(undefined);
                                    else if (expanded && expanded.connection > index) setExpanded({ ...expanded, connection: expanded.connection - 1 });
                                    addConnection.current?.focus();
                                }}
                                onAddKey={() => { setKeyTarget({ profile: selected, connection: index, suggestedId: connection.provider || '' }); setTab('keys'); }} />)}
                        </CardList>}
                        <div><Button ref={addConnection} size="small" type="text" icon={<PlusOutlined aria-hidden />} onClick={() => {
                            setExpanded({ connection: profile.connections.length });
                            update({ connections: [...profile.connections, { provider: '', api: 'openai-completions', baseUrl: '', secretRef: '', models: [] }] });
                        }}>Add connection</Button></div>
                    </div>
                    <div className="kiao-form-stack" role="group" aria-label="Profile checks">
                        <div className="kiao-form-row">
                            <ProfileControl label="Check models" help={<>Verify that <strong>Pi recognises</strong> the configured model IDs.</>}>
                                <Button size="small" loading={checking === 'models'} disabled={!!checking} onClick={() => void check(false)}>Check models</Button>
                            </ProfileControl>
                            <ProfileControl label="Test API connection" help={profile.defaultModel
                                ? <>Send a small request using the <strong>default model</strong> to check the endpoint and key.</>
                                : <>Add a <strong>model ID</strong> to enable the API test.</>}>
                                <Button size="small" type="primary" loading={checking === 'api'} disabled={!!checking || !profile.defaultModel}
                                    onClick={() => void check(true)}>Test API connection</Button>
                            </ProfileControl>
                            <ProfileControl label="Default reasoning level" help={<>Run <strong>Check models</strong> to load the default model’s supported levels.</>}>
                                <Select size="small" className={styles.reasoning} aria-label="Default reasoning level" placeholder="Default reasoning level"
                                    value={profile.defaultEffort || undefined} disabled={!!checking || !checkedDefault}
                                    options={[{ value: '', label: 'Automatic' }, ...(checkedDefault?.efforts ?? (profile.defaultEffort ? [{ value: profile.defaultEffort, label: profile.defaultEffort }] : []))]
                                        .map(option => ({ ...option, title: '' }))}
                                    onChange={defaultEffort => update({ defaultEffort })} />
                            </ProfileControl>
                        </div>
                        {diagnostic && <div role="status"><Alert type={diagnostic.type} showIcon title={diagnostic.message} description={<>
                            {diagnostic.connectionStatus === 'runtime_error' && <p>Retry the test. If Pi stops again, include the technical details when reporting the problem.</p>}
                            {diagnostic.details && <details className={styles.advanced} open={diagnostic.connectionStatus === 'api_error'}><summary>{diagnostic.connectionStatus === 'api_error' ? 'API error details' : 'Technical details'}</summary><pre className={styles.diagnosticDetails}>{diagnostic.details}</pre></details>}
                            {diagnostic.models && <ul className={styles.resultList}>
                            {diagnostic.models.map(model => <li key={model.value}><strong>{model.value}</strong>{model.efforts.length ? ` · reasoning: ${model.efforts.map(effort => effort.label).join(', ')}` : ''}{model.capabilities.imageInput ? ' · accepts images' : ''}</li>)}
                        </ul>}
                        </>} /></div>}
                    </div>
                </>}
            </div> },
            { key: 'keys', label: `API keys (${secrets.length})`, children: <PrivateKeysPanel secrets={keysWithDraftUses}
                suggestedId={keyTarget?.suggestedId ?? ''} onBusyChange={setKeysBusy}
                onStored={async reference => {
                    if (keyTarget) {
                        change({ ...doc, profiles: doc.profiles.map(one => one.id === keyTarget.profile ? { ...one, connections: one.connections.map((connection, index) => index === keyTarget.connection ? { ...connection, secretRef: reference } : connection) } : one) });
                    }
                    setDiagnostic(null); setCheckedModels([]); await refresh(); window.dispatchEvent(new Event(TOOLBOX_CHANGED_EVENT));
                    if (keyTarget) { setTab('profiles'); setKeyTarget(null); }
                }} onDeleted={async () => { setDiagnostic(null); setCheckedModels([]); await refresh(); window.dispatchEvent(new Event(TOOLBOX_CHANGED_EVENT)); }} /> },
            { key: 'advanced', label: 'Advanced', disabled: keysBusy, children: <div className="kiao-compact-form kiao-form-stack" role="group" aria-label="External Pi installation">
                <div className={`kiao-form-row ${styles.compactFields}`}>
                    <ProfileControl label="Installation name" required>
                        <Input size="small" aria-label="Installation id" placeholder="Installation name" value={external.id} required
                            onChange={event => setExternal({ ...external, id: event.target.value })} />
                    </ProfileControl>
                    <ProfileControl label="Installation version"><Input size="small" aria-label="Installation version" value={piRelease.version} readOnly /></ProfileControl>
                </div>
                <ProfileControl label="Executable path" required help={<>Enter an <strong>absolute path</strong> on the runner.</>}>
                    <Input size="small" aria-label="Installation executable" placeholder="Executable path" value={external.path} required
                        onChange={event => setExternal({ ...external, path: event.target.value })} />
                </ProfileControl>
                <div><Button size="small" disabled={!external.id || !external.path} onClick={() => change({ ...doc, installations: [...doc.installations.filter(one => one.id !== external.id), { ...external, ...piRelease, engine: 'pi', external: true }] })}>Declare installation</Button></div>
                {saveError && <Alert type="warning" title="Changes not saved" description={saveError} />}
            </div> },
        ]} />
        </ConfigProvider>
    </>;
};
