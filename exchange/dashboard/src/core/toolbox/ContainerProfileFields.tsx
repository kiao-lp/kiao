import { useId, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Button, Select, theme } from 'antd';
import { CloseCircleFilled, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { nanoid } from 'nanoid';
import type { ContainerProfile, ContainerProfileGrant, ContainerProfileMount } from 'kiao-worker';
import { Tooltip } from '../ui-foundation/feedback/Tooltip';
import { CardList, CardListItem } from '../ui-foundation/layout/CardList';
import styles from './ContainerProfiles.module.css';

type DraftRow<T> = { key: string; value: T };
type FieldFailure = { field?: string; message: string };

export interface ProfileDraft extends Pick<ContainerProfile, 'httpGrants' | 'agentHarnesses'> {
    id: string;
    image: string;
    mounts: DraftRow<ContainerProfileMount>[];
    inheritEnv: string;
    scriptEnv: string;
    channels: DraftRow<ContainerProfileGrant>[];
    turnTimeoutSeconds: string;
}

function mountTarget(mount: ContainerProfileMount): string {
    return mount.folder ? `/workspace/${mount.folder}` : mount.target ?? '';
}

export function profileDraft(profile?: ContainerProfile): ProfileDraft {
    return {
        ...profile,
        id: profile?.id ?? '', image: profile?.image ?? '',
        mounts: profile?.mounts?.map(value => ({ key: mountTarget(value), value })) ?? [],
        inheritEnv: profile?.inheritEnv?.join(', ') ?? '', scriptEnv: profile?.scriptEnv?.join(', ') ?? '',
        channels: profile?.channels?.map(value => ({
            key: JSON.stringify([value.transport, value.destination, value.resource, value.operation]), value,
        })) ?? [],
        turnTimeoutSeconds: String(profile?.turnTimeoutSeconds || ''),
    };
}

export function profileFromDraft(draft: ProfileDraft): ContainerProfile {
    return {
        ...draft, inheritEnv: draft.inheritEnv.split(/[\s,]+/).filter(Boolean),
        scriptEnv: draft.scriptEnv.split(/[\s,]+/).filter(Boolean), turnTimeoutSeconds: Number(draft.turnTimeoutSeconds),
        mounts: draft.mounts.map(row => row.value), channels: draft.channels.map(row => row.value),
    };
}

type Choices = readonly (readonly [value: string, label: string])[];

const mountSources: Choices = [['dcms', 'DCMS path'], ['folder', 'Task subfolder']];
const mountAccess: Choices = [['ro', 'Read-only'], ['rw', 'Read-write']];
const transports: Choices = [
    ['http-status', 'Service status'], ['bitbucket-status', 'Bitbucket status'],
    ['git-ssh', 'Git over SSH'], ['ghcr-push', 'GHCR image push'], ['codex-responses', 'Codex Responses'],
];
const operations: Record<string, Choices> = {
    'http-status': [['GET', 'GET'], ['HEAD', 'HEAD']],
    'bitbucket-status': [['GET', 'GET']],
    'git-ssh': [['read', 'Read'], ['write', 'Write']],
    'ghcr-push': [['PUSH', 'Push']],
    'codex-responses': [['POST', 'POST']],
};

function newGrant(transport: string): ContainerProfileGrant {
    const empty = { transport, destination: '', resource: '', credential: '', operation: operations[transport][0][0] };
    if (transport === 'bitbucket-status') return { ...empty, destination: 'https://api.bitbucket.org', credential: 'ATLASSIAN_BITBUCKET' };
    if (transport === 'ghcr-push') return { ...empty, destination: 'https://ghcr.io' };
    if (transport === 'codex-responses') return {
        ...empty, destination: 'https://api.openai.com', resource: '/v1/responses', credential: 'CODEX_RESPONSES_KEY',
    };
    return empty;
}

interface FieldProps {
    label: string;
    help?: ReactNode;
    placeholder?: string;
    value: string;
    onChange: (value: string) => void;
    options?: Choices;
    required?: boolean;
    disabled?: boolean;
    error?: string;
    visibleLabel?: boolean;
    wide?: boolean;
    seconds?: boolean;
    autoFocus?: boolean;
}

function Field({ label, help, placeholder, value, onChange, options, required, disabled, error, visibleLabel,
    wide, seconds, autoFocus }: FieldProps) {
    const id = useId();
    const { token } = theme.useToken();
    const props = {
        id, value, disabled, autoFocus, 'aria-label': label, 'aria-invalid': error ? true : undefined,
        'aria-describedby': error ? `${id}-error` : undefined,
    };
    const choices = options?.map(([value, label]) => ({ value, label, title: '' }));
    if (choices && !choices.some(choice => choice.value === value)) choices.unshift({ value, label: value, title: '' });
    const hint = <><strong>{label}</strong>{help && <>: {help}</>}
        {required && <> <span aria-hidden="true" style={{ color: token.colorError }}>*</span></>}
    </>;
    return <div className={wide ? styles.wideField : styles.field}>
        {visibleLabel && <label htmlFor={id}>{label}</label>}
        <Tooltip title={hint} trigger={['hover', 'focus']}>
            <span className={styles.inputTarget}>
                {choices ? <Select {...props} size="small" aria-required={required} status={error ? 'error' : undefined}
                    options={choices} onChange={onChange} />
                    : <input {...props} required={required} onChange={event => onChange(event.target.value)}
                    className="kiao-form-control" placeholder={placeholder ?? label} type={seconds ? 'number' : 'text'}
                    min={seconds ? 0 : undefined} max={seconds ? 2147483647 : undefined} autoComplete="off" spellCheck={false} />}
            </span>
        </Tooltip>
        {error && <span id={`${id}-error`} className={styles.fieldError} role="alert">
            <CloseCircleFilled aria-hidden="true" />{error}
        </span>}
    </div>;
}

function ProfileCard({ name, field, failure, added, disabled, removeLabel, onRemove, children }: {
    name: string;
    field: string;
    failure?: FieldFailure;
    added: boolean;
    disabled: boolean;
    removeLabel: string;
    onRemove: () => void;
    children: ReactNode;
}) {
    const id = useId();
    const cardFailure = failure?.field === field || failure?.field?.startsWith(`${field}.`) ? failure : undefined;
    const error = cardFailure?.field === field ? cardFailure.message : undefined;
    const [disclosure, setDisclosure] = useState({ expanded: added || !!cardFailure, failure: cardFailure });
    const { expanded } = disclosure;
    const setExpanded = (next: boolean) => setDisclosure({ expanded: next, failure: cardFailure });
    if (disclosure.failure !== cardFailure) setExpanded(expanded || !!cardFailure);

    return <CardListItem name={name} expanded={expanded} onToggle={() => setExpanded(!expanded)} keepMounted
        menuDisabled={disabled} menuItems={[{ key: 'remove', label: removeLabel, icon: <DeleteOutlined aria-hidden />, danger: true, onClick: onRemove }]}>
        <div className="kiao-form-row" role={error ? 'group' : undefined} aria-label={error ? name : undefined}
            aria-invalid={error ? true : undefined} aria-describedby={error ? id : undefined} tabIndex={error ? -1 : undefined}
            onInvalid={() => {
                // Reveal the invalid control before the browser moves focus to it.
                if (!expanded) flushSync(() => setExpanded(true));
            }}>
            {children}
            {error && <span id={id} className={styles.rowError} role="alert">
                <CloseCircleFilled aria-hidden="true" />{error}
            </span>}
        </div>
    </CardListItem>;
}

export function ContainerProfileFields({ draft, creating, disabled, onChange, failure }: {
    draft: ProfileDraft;
    creating: boolean;
    disabled: boolean;
    onChange: (patch: Partial<ProfileDraft>) => void;
    failure?: FieldFailure;
}) {
    const [addedRow, setAddedRow] = useState<DraftRow<ContainerProfileMount | ContainerProfileGrant>>();
    const addMountButton = useRef<HTMLButtonElement>(null);
    const addChannelButton = useRef<HTMLButtonElement>(null);
    const error = (field: string) => failure?.field === field ? failure.message : undefined;
    const setMount = (index: number, mount: ContainerProfileMount) => {
        onChange({ mounts: draft.mounts.map((row, i) => i === index ? { ...row, value: mount } : row) });
    };
    const setGrant = (index: number, grant: ContainerProfileGrant) => {
        onChange({ channels: draft.channels.map((row, i) => i === index ? { ...row, value: grant } : row) });
    };

    function addMount() {
        const row: DraftRow<ContainerProfileMount> = { key: nanoid(), value: { source: '', target: '', access: 'ro' } };
        setAddedRow(row);
        onChange({ mounts: [...draft.mounts, row] });
    }

    function addChannel() {
        const row = { key: nanoid(), value: newGrant('http-status') };
        setAddedRow(row);
        onChange({ channels: [...draft.channels, row] });
    }

    return <fieldset className={`${styles.fields} kiao-compact-form kiao-list-item-groups`} disabled={disabled} aria-label="Container settings">
        <div className="kiao-form-row">
            {creating && <Field label="Profile ID" value={draft.id} autoFocus required disabled={disabled} error={error('id')}
                help={<>Use a <strong>stable ID</strong> for tasks and conversations.</>} onChange={id => onChange({ id })} />}
            <Field label="Pinned image" value={draft.image} wide required disabled={disabled} error={error('image')}
                help={<>Enter a repository digest or a <strong>SHA-256 image ID</strong>.</>} onChange={image => onChange({ image })} />
            <Field label="Turn timeout (seconds)" value={draft.turnTimeoutSeconds} seconds disabled={disabled} error={error('turnTimeoutSeconds')}
                help={<>Limit each <strong>Codex turn</strong>. Leave empty for the default.</>}
                onChange={turnTimeoutSeconds => onChange({ turnTimeoutSeconds })} />
        </div>
        <div role="group" aria-label="Environment variables" className="kiao-form-row">
            <Field label="Inherit from worker" visibleLabel placeholder="Variable names" value={draft.inheritEnv} disabled={disabled}
                error={error('inheritEnv')} help={<>Enter <strong>public environment variable names</strong> separated by commas.</>}
                onChange={inheritEnv => onChange({ inheritEnv })} />
            <Field label="Allow from task" visibleLabel placeholder="Variable names" value={draft.scriptEnv} disabled={disabled}
                error={error('scriptEnv')} help={<>Enter the <strong>variable names</strong> a System Script card may set.</>}
                onChange={scriptEnv => onChange({ scriptEnv })} />
        </div>
        <div className={`${styles.group} kiao-form-stack`}>
            {draft.mounts.length > 0 && <CardList label="Mounts">
                {draft.mounts.map((row, index) => {
                    const mount = row.value;
                    const relative = mount.folder !== undefined;
                    const field = `mounts.${index}`;
                    return <ProfileCard key={row.key} name={mountTarget(mount) || mount.source || 'New mount'}
                        field={field} failure={failure} added={row === addedRow} disabled={disabled} removeLabel="Remove mount"
                        onRemove={() => {
                            onChange({ mounts: draft.mounts.filter(item => item.key !== row.key) });
                            addMountButton.current?.focus();
                        }}>
                        <Field label="Mount source" value={relative ? 'folder' : 'dcms'} options={mountSources} disabled={disabled}
                            onChange={kind => setMount(index, kind === 'folder' ? { folder: '', access: mount.access }
                                : { source: '', target: '', access: mount.access })} />
                        {relative ? <Field label="Task subfolder" value={mount.folder ?? ''} disabled={disabled} required wide
                            error={error(`${field}.folder`)}
                            help={<>Enter <strong>one subfolder name</strong> such as <code>reports</code> to mount it at <code>/workspace/reports</code>.</>}
                            onChange={folder => setMount(index, { ...mount, folder })} /> : <>
                            <Field label="DCMS source path" value={mount.source ?? ''} disabled={disabled} required wide
                                autoFocus={row === addedRow} error={error(`${field}.source`)}
                                help={<>Enter <code>/</code> for the <strong>whole DCMS root</strong> or a folder path such as <code>/checkouts/project</code>.</>}
                                onChange={source => setMount(index, { ...mount, source })} />
                            <Field label="Container target" value={mount.target ?? ''} disabled={disabled} required wide
                                error={error(`${field}.target`)}
                                help={<>Use <code>/workspace</code> for a <strong>single mount</strong>. For multiple mounts, choose separate directories such as <code>/workspace/project</code>.</>}
                                onChange={target => setMount(index, { ...mount, target })} />
                        </>}
                        <Field label="Mount access" value={mount.access} options={mountAccess} disabled={disabled}
                            error={error(`${field}.access`)}
                            help={<>Changes through a <strong>read-write mount</strong> persist in the source folder.</>}
                            onChange={access => setMount(index, { ...mount, access: access as ContainerProfileMount['access'] })} />
                    </ProfileCard>;
                })}
            </CardList>}
            <Button ref={addMountButton} size="small" type="text" icon={<PlusOutlined aria-hidden />} disabled={disabled} onClick={addMount}>Add mount</Button>
        </div>
        <div className={`${styles.group} kiao-form-stack`}>
            {draft.channels.length > 0 && <CardList label="Service channels">
                {draft.channels.map((row, index) => {
                    const grant = row.value;
                    const transportName = transports.find(([value]) => value === grant.transport)?.[1] ?? grant.transport;
                    const endpoint = [grant.operation, grant.destination, grant.resource].filter(Boolean).join(' ');
                    return <ProfileCard key={row.key} name={[transportName, endpoint].filter(Boolean).join(' · ')}
                        field={`channels.${index}`} failure={failure} added={row === addedRow} disabled={disabled} removeLabel="Remove service channel"
                        onRemove={() => {
                            onChange({ channels: draft.channels.filter(item => item.key !== row.key) });
                            addChannelButton.current?.focus();
                        }}>
                        <Field label="Channel transport" value={grant.transport} options={transports} disabled={disabled} autoFocus={row === addedRow}
                            onChange={transport => setGrant(index, newGrant(transport))} />
                        <Field label="Destination" value={grant.destination} disabled={disabled} required wide
                            help={<>Enter the <strong>service address</strong> for the grant.</>}
                            onChange={destination => setGrant(index, { ...grant, destination })} />
                        <Field label="Resource" value={grant.resource} disabled={disabled} required wide
                            placeholder={grant.transport === 'ghcr-push' ? '/owner/image:tag' : undefined}
                            help={grant.transport === 'ghcr-push' ? <>Enter the <strong>exact image and tag</strong> the worker may push.</>
                                : <>Enter the <strong>exact resource path</strong> the task may access.</>}
                            onChange={resource => setGrant(index, { ...grant, resource })} />
                        <Field label="Operation" value={grant.operation} disabled={disabled} options={operations[grant.transport] ?? []}
                            onChange={operation => setGrant(index, { ...grant, operation })} />
                        <Field label="Credential reference" value={grant.credential} disabled={disabled} required wide
                            help={<>Enter the <strong>Credential Store reference</strong> for this operation.</>}
                            onChange={credential => setGrant(index, { ...grant, credential })} />
                    </ProfileCard>;
                })}
            </CardList>}
            <Button ref={addChannelButton} size="small" type="text" icon={<PlusOutlined aria-hidden />} disabled={disabled}
                onClick={addChannel}>Add service channel</Button>
        </div>
    </fieldset>;
}
