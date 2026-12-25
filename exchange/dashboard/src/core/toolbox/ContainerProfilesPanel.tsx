import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { Alert, theme } from 'antd';
import { CloseOutlined, DeleteOutlined, PlusOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import { ContainerProfileError, type ContainerProfileEntry, type ToolboxComponent } from 'kiao-worker';
import { CentralPanelControls } from '../dashboard-ui/documents/CentralStack-ctx';
import { usePluginCapabilities } from '../extensibility/PluginList-ctx';
import { useWorkerClient } from '../files/service/ui';
import { AsyncList } from '../ui-foundation/feedback/AsyncList';
import { useConfirmation } from '../ui-foundation/forms/ConfirmationDialog';
import { CardList, CardListItem } from '../ui-foundation/layout/CardList';
import { IconButton } from '../ui-foundation/toolbar/IconButton';
import { ContainerProfileFields, profileDraft, profileFromDraft, type ProfileDraft } from './ContainerProfileFields';
import { DockerDiagnosticHelp, dockerStatusLabels } from './DockerDiagnostic';
import { CONTAINER_PROFILES_CHANGED_EVENT, TOOLBOX_CHANGED_EVENT } from './events';
import { PROFILE_TERMINAL_CAPABILITY, type ProfileTerminalContribution } from './profileTerminalContract';
import styles from './ContainerProfiles.module.css';

const byId = (a: ContainerProfileEntry, b: ContainerProfileEntry) => a.profile.id.localeCompare(b.profile.id);
const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

export function ContainerProfilesPanel() {
    const client = useWorkerClient();
    const { token } = theme.useToken();
    const [entries, setEntries] = useState<ContainerProfileEntry[]>();
    const [reading, setReading] = useState(true);
    const [error, setError] = useState('');
    const [adding, setAdding] = useState(false);
    const reader = useRef<AbortController>(null);
    const addButton = useRef<HTMLButtonElement>(null);
    const composer = useRef<HTMLDivElement>(null);
    const composerId = useId();

    const refresh = useCallback(async () => {
        reader.current?.abort();
        const request = new AbortController();
        reader.current = request;
        setReading(true);
        try {
            const profiles = await client.getContainerProfileEntries(request.signal);
            if (request.signal.aborted) return;
            setEntries(profiles.sort(byId));
            setError('');
        } catch (cause) {
            if (!request.signal.aborted) setError(errorMessage(cause));
        } finally {
            if (!request.signal.aborted) setReading(false);
        }
    }, [client]);

    useEffect(() => {
        void refresh();
        window.addEventListener(CONTAINER_PROFILES_CHANGED_EVENT, refresh);
        return () => {
            reader.current?.abort();
            window.removeEventListener(CONTAINER_PROFILES_CHANGED_EVENT, refresh);
        };
    }, [refresh]);

    function applyChange(id: string, entry?: ContainerProfileEntry) {
        setEntries(current => {
            const others = (current ?? []).filter(item => item.profile.id !== id);
            return entry ? [...others, entry].sort(byId) : others;
        });
        window.dispatchEvent(new Event(CONTAINER_PROFILES_CHANGED_EVENT));
    }

    function closeComposer() {
        setAdding(false);
        addButton.current?.focus();
    }

    return <div className={styles.panel} style={{ '--profile-error': token.colorErrorText } as CSSProperties}>
        <CentralPanelControls caption="Execution profiles">
            <IconButton label={reading ? 'Refreshing profiles' : 'Refresh profiles'} tooltip icon={<ReloadOutlined />}
                disabled={reading} loading={reading} onClick={() => void refresh()} />
            <IconButton ref={addButton} label="Add execution profile" tooltip icon={<PlusOutlined />} disabled={!entries}
                aria-expanded={adding} aria-controls={composerId}
                onClick={() => adding ? composer.current?.querySelector('input')?.focus() : setAdding(true)} />
        </CentralPanelControls>
        <DockerReadiness />
        {(error || !entries) && <AsyncList loading={reading} loadingLabel="Loading execution profiles"
            error={error} errorTitle="Could not load execution profiles" onRetry={() => void refresh()} retrying={reading} />}
        <div id={composerId} ref={composer} hidden={!adding}>
            {adding && <ContainerProfileEditor onSave={entry => { applyChange(entry.profile.id, entry); closeComposer(); }} onCancel={closeComposer} />}
        </div>
        {entries && <AsyncList empty={!entries.length && !adding && !error ? 'No execution profiles' : undefined}>
            <CardList label="Execution profiles">
                {entries.map(entry => <ContainerProfileEditor key={entry.profile.id} entry={entry}
                    onSave={saved => applyChange(saved.profile.id, saved)} onDelete={() => applyChange(entry.profile.id)} />)}
            </CardList>
        </AsyncList>}
    </div>;
}

function DockerReadiness() {
    const client = useWorkerClient();
    const reader = useRef<AbortController>(null);
    const [reading, setReading] = useState(true);
    const [check, setCheck] = useState<{ component: ToolboxComponent; canInstall: boolean }>();

    const refresh = useCallback(async () => {
        reader.current?.abort();
        const request = new AbortController();
        reader.current = request;
        setReading(true);
        try {
            const toolbox = await client.getToolbox(request.signal);
            const component = toolbox.components.find(row => row.dockerStatus);
            if (!request.signal.aborted) {
                setCheck(component ? { component, canInstall: toolbox.enabled && !!component.canInstall } : undefined);
            }
        } catch {
            if (!request.signal.aborted) setCheck(undefined);
        } finally {
            if (!request.signal.aborted) setReading(false);
        }
    }, [client]);

    useEffect(() => {
        void refresh();
        window.addEventListener(TOOLBOX_CHANGED_EVENT, refresh);
        return () => {
            reader.current?.abort();
            window.removeEventListener(TOOLBOX_CHANGED_EVENT, refresh);
        };
    }, [refresh]);

    const status = check?.component.dockerStatus;
    const summary = status === 'ready' ? 'Worker ready to run execution profiles'
        : status ? `Docker Engine · ${dockerStatusLabels[status]}`
        : reading ? 'Checking Docker Engine…' : 'Could not check Docker Engine';

    return <section aria-label="Docker readiness" className={styles.dockerCheck}>
        <div className={styles.dockerStatus}>
            <strong role="status">{summary}</strong>
            <IconButton label="Check Docker again" tooltip icon={<ReloadOutlined />} loading={reading} disabled={reading}
                onClick={() => void refresh()} />
        </div>
        {check && status !== 'ready' &&
            <DockerDiagnosticHelp component={check.component} canInstall={check.canInstall} linkToToolbox />}
    </section>;
}

function ContainerProfileEditor({ entry, onSave, onCancel, onDelete }: {
    entry?: ContainerProfileEntry;
    onSave: (entry: ContainerProfileEntry) => void;
    onCancel?: () => void;
    onDelete?: () => void;
}) {
    const client = useWorkerClient();
    const confirm = useConfirmation();
    const ProfileTerminalAction = usePluginCapabilities()[PROFILE_TERMINAL_CAPABILITY]?.[0] as ProfileTerminalContribution | undefined;
    const form = useRef<HTMLFormElement>(null);
    const pending = useRef(false);
    const [expanded, setExpanded] = useState(false);
    const [saving, setSaving] = useState(false);
    const [draft, setDraft] = useState<{ revision?: string; profile: ProfileDraft }>();
    const [failure, setFailure] = useState<{ field?: string; message: string }>();
    const value = draft?.profile ?? profileDraft(entry?.profile);
    const stale = draft && draft.revision !== entry?.revision;
    const saveLabel = saving ? (entry ? 'Saving profile' : 'Creating profile') : (entry ? 'Save profile' : 'Create profile');

    useEffect(() => {
        if (!saving && failure?.field) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }, [failure, saving]);

    function update(patch: Partial<ProfileDraft>) {
        setDraft({ revision: draft ? draft.revision : entry?.revision, profile: { ...value, ...patch } });
        setFailure(undefined);
    }

    function discard() {
        setDraft(undefined);
        setFailure(undefined);
    }

    async function save() {
        if (!draft || stale || pending.current) return;
        pending.current = true;
        setSaving(true);
        setFailure(undefined);
        try {
            const saved = await client.saveContainerProfile(profileFromDraft(draft.profile), draft.revision);
            onSave(saved);
            discard();
        } catch (cause) {
            const field = cause instanceof ContainerProfileError ? cause.field : undefined;
            setFailure({ field, message: mutationError(cause) });
        } finally {
            pending.current = false;
            setSaving(false);
        }
    }

    function deleteProfile(saved: ContainerProfileEntry) {
        confirm({ title: `Delete ${saved.profile.id}?`,
            description: 'New runs that use this profile will fail until an available profile is selected.',
            onConfirm: async () => {
                try {
                    await client.deleteContainerProfile(saved.profile.id, saved.revision);
                    onDelete?.();
                } catch (cause) {
                    throw new Error(mutationError(cause));
                }
            },
        });
    }

    const editor = <form ref={form} className={styles.editor} aria-label={entry ? `Settings for ${entry.profile.id}` : 'New execution profile'}
        onSubmit={event => { event.preventDefault(); void save(); }}>
        <ContainerProfileFields draft={value} creating={!entry} disabled={saving} onChange={update} failure={failure} />
        {stale && <Alert type="warning" showIcon title="This profile changed on the worker. Discard your draft to see the current settings." />}
        {failure && !failure.field && <Alert type="error" showIcon title={failure.message} />}
        <div className={styles.actions}>
            {entry && ProfileTerminalAction && <ProfileTerminalAction entry={entry} disabled={!!draft || saving} />}
            {(!entry || draft) && <IconButton label={entry ? 'Discard changes' : 'Cancel new profile'} tooltip icon={<CloseOutlined />}
                disabled={saving} onClick={entry ? discard : onCancel} />}
            <IconButton label={saveLabel} tooltip icon={<SaveOutlined />} type="primary" disabled={!draft || saving || !!stale} loading={saving}
                onClick={() => form.current?.requestSubmit()} />
        </div>
    </form>;

    if (!entry) return <div className={styles.composer}>{editor}</div>;
    return <CardListItem name={entry.profile.id} expanded={expanded} onToggle={() => setExpanded(open => !open)}
        menuDisabled={saving} menuItems={[{ key: 'delete', label: 'Delete profile', icon: <DeleteOutlined aria-hidden />, danger: true,
            onClick: () => deleteProfile(entry) }]}>
        {editor}
    </CardListItem>;
}

function mutationError(cause: unknown): string {
    if (cause instanceof ContainerProfileError && (cause.response.status === 404 || cause.response.status === 412)) {
        return 'This profile changed or was deleted on the worker. Refresh the list and review the current settings.';
    }
    return errorMessage(cause);
}
