import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Empty, Input, Popconfirm, Select, Spin, Tag } from 'antd';
import type { CredentialCatalog, CredentialEntry, CredentialPatch, CredentialProcedure } from 'kiao-worker';
import { useWorkerClient } from '../files/service/ui';
import { TOOLBOX_CHANGED_EVENT } from '../toolbox/events';
import { FormField } from '../ui-foundation/forms/FormField';
import { ChatLoginPanel } from './ChatLoginPanel';
import { ChatSignIn } from './ChatSignIn';
import styles from '../toolbox/HarnessProfiles.module.css';

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function CredentialEditor({ entry, procedure, refresh, creating }: {
    entry: CredentialEntry;
    procedure?: CredentialProcedure;
    refresh: () => Promise<void>;
    creating?: boolean;
}) {
    const client = useWorkerClient();
    const [patch, setPatch] = useState<CredentialPatch>({});
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const dirty = Object.keys(patch).length > 0;
    const change = async (action: 'Save' | 'Test' | 'Clear') => {
        setBusy(action);
        setError('');
        try {
            if (action === 'Test') await client.testCredential(entry.id);
            if (action === 'Clear') await client.clearCredential(entry.id);
            if (action === 'Save') {
                for (const field of entry.fields) {
                    let pattern: RegExp | undefined;
                    // The worker also accepts Go regular expressions without a JavaScript equivalent.
                    try { if (field.pattern) pattern = new RegExp(field.pattern); } catch { /* validated by the worker */ }
                    const value = patch[field.name];
                    if (value && pattern && !pattern.test(field.name === 'secret' ? value : value.trim())) {
                        throw new Error(field.message || `Check ${field.label}.`);
                    }
                }
                await client.saveCredential(entry.id, patch);
            }
            setPatch({});
        } catch (cause) {
            setError(errorText(cause));
        } finally {
            await refresh();
            setBusy('');
        }
    };
    const signedIn = () => {
        setPatch({});
        setError('');
        void refresh();
    };
    const configured = entry.hasSecret || entry.user || entry.url;
    const status = entry.readOnly ? 'Set at launch'
        : entry.tested ? 'Tested successfully'
        : !configured ? 'Not configured'
        : entry.test ? 'Untested' : 'Configured';
    return <section className={styles.section} aria-label={entry.name}>
        <div className={styles.row}>
            <h3>{entry.name}</h3>
            <Tag color={entry.tested ? 'green' : undefined}>{status}</Tag>
        </div>
        <div className={styles.row}>
            <code className={styles.keyValue}>{entry.id}</code>
            {entry.scope && <span>{entry.scope === 'shared' ? 'Shared across projects' : 'Local to this project'}</span>}
        </div>
        {entry.description && <p>{entry.description}</p>}
        {entry.readOnly ? entry.url && <span>{entry.url}</span> : <form className={styles.sectionForm} onSubmit={event => { event.preventDefault(); void change('Save'); }}>
            <div className={styles.fields}>
                {entry.fields.map(field => {
                    const secret = field.name === 'secret';
                    const value = patch[field.name] ?? (field.name === 'secret' ? '' : entry[field.name] ?? '');
                    const props = {
                        value, 'aria-label': field.label, disabled: !!busy,
                        required: !field.optional && !(secret && entry.hasSecret),
                        placeholder: secret && entry.hasSecret ? 'Leave blank to keep the saved value' : undefined,
                        onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                            const next = { ...patch, [field.name]: event.target.value };
                            if (secret && !event.target.value && entry.hasSecret) delete next.secret;
                            setPatch(next);
                        },
                    };
                    return <FormField key={field.name} label={field.label} help={field.optional ? 'Optional' : undefined}>
                        {field.multiline ? <Input.TextArea {...props} autoComplete="off" rows={3} spellCheck={false} /> :
                            secret ? <Input.Password {...props} autoComplete="new-password" /> :
                                <Input {...props} type={field.name === 'url' ? 'url' : 'text'} autoComplete="off" />}
                    </FormField>;
                })}
            </div>
            {error && <Alert type="error" showIcon title={error} />}
            <div className={styles.row}>
                <Button type="primary" htmlType="submit" disabled={!dirty || !!busy} loading={busy === 'Save'}>Save</Button>
                {entry.test && !creating && <Button disabled={dirty || !configured || !!busy} loading={busy === 'Test'} onClick={() => void change('Test')}>Test</Button>}
                {procedure?.kind === 'code' && <ChatLoginPanel standalone status={null} onSignedIn={signedIn} />}
                {procedure?.kind === 'device' && procedure.harness && <ChatSignIn harness={procedure.harness} label={procedure.harness}
                    login={{ enabled: true, methods: procedure.methods ?? [] }} onSignedIn={signedIn} />}
                {configured && <Popconfirm title={`Clear the saved values for ${entry.name}?`} okText="Clear" onConfirm={() => void change('Clear')}>
                    <Button danger disabled={!!busy}>Clear</Button>
                </Popconfirm>}
            </div>
        </form>}
    </section>;
}

export function CredentialStorePanel() {
    const client = useWorkerClient();
    const [catalog, setCatalog] = useState<CredentialCatalog>();
    const [error, setError] = useState('');
    const [family, setFamily] = useState<string>();
    const [name, setName] = useState('');
    const latestRead = useRef(0);
    const refresh = useCallback(async () => {
        const read = ++latestRead.current;
        try {
            const next = await client.credentials();
            if (read !== latestRead.current) return;
            setCatalog(next);
            setError('');
        } catch (cause) {
            if (read !== latestRead.current) return;
            setCatalog(undefined);
            setError(errorText(cause));
        }
    }, [client]);
    useEffect(() => {
        void refresh();
        window.addEventListener(TOOLBOX_CHANGED_EVENT, refresh);
        return () => {
            latestRead.current++;
            window.removeEventListener(TOOLBOX_CHANGED_EVENT, refresh);
        };
    }, [refresh]);
    const template = catalog?.templates.find(item => item.id === family);
    const id = template && template.id + name;
    const exists = catalog?.entries.some(item => item.id === id);
    return <div className={styles.panel}>
        <header className={styles.header}><h2>Credential Store</h2></header>
        {error && <Alert type="error" showIcon title={error} action={<Button onClick={refresh}>Retry</Button>} />}
        {!catalog && !error && <Spin aria-label="Loading credentials" />}
        {catalog && <>
            {catalog.manifestError && <Alert type="error" showIcon title={catalog.manifestError} />}
            {catalog.entries.map(entry => <CredentialEditor key={entry.id} entry={entry} refresh={refresh}
                procedure={entry.acquire ? catalog.procedures[entry.acquire] : undefined} />)}
            {!catalog.entries.length && <Empty description="No credentials required" />}
            <section className={styles.section}>
                <h3>Add a named key</h3>
                <div className={styles.fields}>
                    <FormField label="Key type"><Select aria-label="Key type" placeholder="Select key type" value={template?.id}
                        onChange={setFamily} options={catalog.templates.map(item => ({ value: item.id, label: item.name.replace(/ · $/, '') }))} /></FormField>
                    <FormField label="Key name"><Input aria-label="Key name" value={name} onChange={e => setName(e.target.value)} /></FormField>
                </div>
                {template && name && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(name) && <Alert type="error" title="Use up to 96 letters, numbers, dots, dashes or underscores. Start with a letter or number." />}
                {template && id && !exists && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(name) &&
                    <CredentialEditor key={id} entry={{ ...template, id, name: template.name + name }} refresh={refresh} creating />}
            </section>
        </>}
    </div>;
}
