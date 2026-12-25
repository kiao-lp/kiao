import { useRef, useState } from 'react';
import { Alert, Button, type MenuProps } from 'antd';
import { ApiOutlined, CheckCircleOutlined, DeleteOutlined, DownOutlined, LockOutlined, SaveOutlined, UpOutlined } from '@ant-design/icons';
import type { CredentialEntry, CredentialFieldName, CredentialPatch, CredentialProcedure } from 'kiao-worker';
import { useWorkerClient } from '../files/service/ui';
import { TOOLBOX_CHANGED_EVENT } from '../toolbox/events';
import { Tooltip } from '../ui-foundation/feedback/Tooltip';
import { useConfirmation } from '../ui-foundation/forms/ConfirmationDialog';
import { CardListItem } from '../ui-foundation/layout/CardList';
import { ChatLoginPanel } from './ChatLoginPanel';
import { ChatSignIn } from './ChatSignIn';
import { CredentialFields, CredentialHint, CredentialPermissions, savedValue, type FieldErrors } from './CredentialFields';
import { CredentialRequest } from './CredentialRequest';
import styles from './CredentialStore.module.css';

type Action = 'Save' | 'Test' | 'Clear';
type NewKey = { valid: boolean; setBusy: (busy: boolean) => void };

// The credential API returns validation messages as text. Leave unrecognised failures on the form.
function rejectedField(entry: CredentialEntry, message: string): CredentialFieldName | undefined {
    const field = entry.fields.find(field => message === field.message || message === `Enter ${field.label}.` || message === `Check ${field.label}.`);
    if (field) return field.name;
    if (message.startsWith('Enter an HTTP or HTTPS URL')) return 'url';
    if (entry.fields.some(field => field.name === 'connectionName') && /connection name|this name already/.test(message)) return 'connectionName';
    if (entry.connection && message.includes('site URL')) return 'url';
    if (entry.allowGitPush === undefined) return;
    if (/exact repository address|SSH URL/.test(message)) return 'url';
    if (/SSH server (public )?key/.test(message)) return 'hostKey';
    if (message.includes('unencrypted OpenSSH or PEM private key')) return 'secret';
}

export function CredentialEditor({ entry, procedure, open, setOpen, refresh, onChanged, newKey, focusSummary }: {
    entry: CredentialEntry;
    procedure?: CredentialProcedure;
    open: boolean;
    setOpen?: (open: boolean) => void;
    refresh: () => Promise<void>;
    onChanged: (entry: CredentialEntry) => void;
    newKey?: NewKey;
    focusSummary?: (button: HTMLButtonElement | null) => void;
}) {
    const client = useWorkerClient();
    const confirm = useConfirmation();
    const form = useRef<HTMLFormElement>(null);
    const pending = useRef(false);
    const [patch, setPatch] = useState<CredentialPatch>({});
    const [busy, setBusy] = useState<Action>();
    const [error, setError] = useState('');
    const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
    const configured = entry.connection ? entry.hasSecret : !!(entry.hasSecret || entry.user || entry.url);
    const hasFields = entry.fields.length > 0;
    const dirty = Object.keys(patch).length > 0;
    const status = entry.readOnly ? 'Set at launch' : entry.tested ? 'Tested successfully'
        : !configured ? 'Not configured' : entry.test ? 'Untested' : 'Configured';

    function update(change: CredentialPatch) {
        setPatch(previous => {
            const next = { ...previous, ...change };
            for (const { name } of entry.fields) {
                if (next[name] === savedValue(entry, name)) delete next[name];
            }
            if (next.allowGitPush === entry.allowGitPush) delete next.allowGitPush;
            if (next.allowSystemScripts === entry.allowSystemScripts) delete next.allowSystemScripts;
            return next;
        });
        setError('');
        setFieldErrors(previous => {
            const next = { ...previous };
            for (const { name } of entry.fields) if (name in change) delete next[name];
            return next;
        });
    }

    function invalid(name: CredentialFieldName, message: string) {
        setFieldErrors(previous => ({ ...previous, [name]: message }));
    }

    async function change(action: Action) {
        if (pending.current || entry.readOnly) return;
        if (action === 'Save') {
            if (!dirty || newKey?.valid === false) return;
            for (const field of entry.fields) {
                const value = patch[field.name];
                if (!value || !field.pattern) continue;
                let pattern: RegExp;
                // The worker also validates Go regular expressions without a JavaScript equivalent.
                try { pattern = new RegExp(field.pattern); } catch { continue; }
                if (pattern.test(field.name === 'secret' ? value : value.trim())) continue;
                invalid(field.name, field.message || `Check ${field.label}.`);
                (form.current?.elements.namedItem(field.name) as HTMLElement | null)?.focus();
                return;
            }
        }
        pending.current = true;
        setBusy(action);
        newKey?.setBusy(true);
        setError('');
        setFieldErrors({});
        try {
            // Bind creation to the site the owner saw, even when OpenAPI fixes it.
            const values = entry.connection && !entry.connection.name ? { url: entry.url, ...patch } : patch;
            const updated = action === 'Save' ? await client.saveCredential(entry.id, values)
                : action === 'Test' ? await client.testCredential(entry.id) : await client.clearCredential(entry.id);
            onChanged(updated);
            setPatch({});
            if (action === 'Test' && updated.verifiedAccount) setOpen?.(true);
            if (action === 'Clear' && entry.id === 'VIBE_TOKEN') {
                window.dispatchEvent(new Event(TOOLBOX_CHANGED_EVENT));
            }
        } catch (cause) {
            if (action === 'Clear') throw cause; // The confirmation stays open for a retry.
            const message = (cause instanceof Error ? cause.message : String(cause)).trim();
            const field = action === 'Save' && rejectedField(entry, message);
            if (field) invalid(field, message); else setError(message);
            setOpen?.(true);
        } finally {
            void refresh();
            pending.current = false;
            setBusy(undefined);
            newKey?.setBusy(false);
        }
    }

    const signedIn = () => { setPatch({}); setError(''); setFieldErrors({}); void refresh(); };
    const items: MenuProps['items'] = [];
    if (setOpen) items.push({ key: 'details', label: open ? 'Hide details' : 'Show details',
        icon: open ? <UpOutlined aria-hidden /> : <DownOutlined aria-hidden />, onClick: () => setOpen(!open) });
    if (configured && !entry.readOnly) {
        if (entry.test) items.push({ key: 'test', label: 'Test connection', icon: <ApiOutlined aria-hidden />, disabled: dirty,
            onClick: () => void change('Test') });
        items.push({ key: 'clear', label: entry.connection ? 'Revoke connection' : 'Clear saved values', icon: <DeleteOutlined aria-hidden />, danger: true,
            onClick: () => confirm({ title: entry.connection ? `Revoke access through ${entry.connection.name}?` : `Clear the saved values for ${entry.name}?`,
                confirmText: entry.connection ? 'Revoke' : 'Clear',
                onConfirm: () => change('Clear') }) });
    }
    const edit = { entry, patch, update, disabled: !!busy };
    const fields = entry.readOnly ? <dl className={`${styles.fields} ${styles.launchValues}`}>
        {entry.fields.map(field => {
            const value = field.name === 'secret' ? (entry.hasSecret ? 'Provided at launch' : undefined) : savedValue(entry, field.name);
            return value && <div key={field.name}><dt>{field.label}</dt><dd>{value}</dd></div>;
        })}
    </dl> :
        <form ref={form} className={styles.form} onSubmit={event => { event.preventDefault(); void change('Save'); }}>
            {hasFields && <CredentialFields {...edit} errors={fieldErrors} onInvalid={invalid} />}
            {entry.verifiedAccount && <div className={styles.account} role="status">
                Verified account <strong>{entry.verifiedAccount}</strong>
            </div>}
            <div className={styles.actions}>
                <CredentialPermissions {...edit} />
                {procedure?.kind === 'code' && <ChatLoginPanel standalone disabled={!!busy} status={null} onSignedIn={signedIn} />}
                {procedure?.kind === 'device' && procedure.harness && <ChatSignIn compact disabled={!!busy} harness={procedure.harness}
                    label={hasFields ? procedure.harness : entry.name}
                    login={{ enabled: true, methods: procedure.methods ?? [] }} onSignedIn={signedIn} />}
                {!hasFields && !procedure && <span>Sign-in is disabled on this worker.</span>}
                {hasFields && <CredentialHint label={busy === 'Save' ? 'Saving changes' : 'Save'}>
                    <span className={styles.save}><Button size="small" type="primary" htmlType="submit" icon={<SaveOutlined />} aria-label="Save"
                        disabled={!dirty || !!busy || newKey?.valid === false} loading={busy === 'Save'} /></span>
                </CredentialHint>}
            </div>
            {error && <Alert type="error" role="alert" showIcon title={error} />}
        </form>;
    const detail = <>
        <div className="kiao-list-item-groups">
            <CredentialRequest entry={entry} configured={configured} draft={!!newKey} />
            {fields}
        </div>
        {entry.connection && <footer className={styles.binding}>
            <code>{entry.connection.type} · {entry.connection.authScheme} · {entry.connection.mode}</code>
            {entry.connection.tokenUrl && <span>Token URL · {entry.connection.tokenUrl}</span>}
        </footer>}
        {!newKey && !entry.connection && <footer><code>{entry.id}</code>
            {entry.scope && <span>{entry.scope === 'shared' ? 'Shared across projects' : 'Local to this project'}</span>}
        </footer>}
    </>;
    if (newKey) return <section className={styles.draft} aria-label={entry.name}>{detail}</section>;

    const statusHelp = entry.readOnly ? <>The worker received these settings <strong>at startup</strong>.</>
        : status === 'Untested' && <>Choose <strong>Test connection</strong> in the entry menu to check the saved settings.</>;
    return <CardListItem name={entry.name} expanded={open} onToggle={setOpen && (() => setOpen(!open))} toggleRef={focusSummary}
        status={<>
            {entry.demand === 'none' && 'No current request · '}
            {entry.demand === 'unknown' && 'Usage unknown · '}
            <Tooltip title={statusHelp && <><strong>{status}</strong>: {statusHelp}</>} trigger={['hover', 'focus']}>
                <span className={styles.status} data-tested={entry.tested && !entry.readOnly || undefined}
                    tabIndex={statusHelp ? 0 : undefined} aria-live="polite">
                    {entry.readOnly ? <LockOutlined aria-hidden /> : entry.tested && <CheckCircleOutlined aria-hidden />}{status}
                </span>
            </Tooltip>
        </>}
        menuItems={items} menuDisabled={!!busy} menuBusyLabel={busy === 'Test' ? 'Testing connection' : busy === 'Clear' ? 'Clearing values' : undefined}>
        {detail}
    </CardListItem>;
}
