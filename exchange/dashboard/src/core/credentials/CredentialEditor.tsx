import { useRef, useState } from 'react';
import { Alert, Button, type MenuProps } from 'antd';
import { ApiOutlined, CheckCircleOutlined, DeleteOutlined, DownOutlined, LockOutlined, SaveOutlined, UpOutlined } from '@ant-design/icons';
import type { CredentialEntry, CredentialFieldName, CredentialPatch, CredentialProcedure } from 'kiao-worker';
import { useWorkerClient } from '../files/service/ui';
import { useConfirmation } from '../ui-foundation/forms/ConfirmationDialog';
import { CardListItem } from '../ui-foundation/layout/CardList';
import { ChatLoginPanel } from './ChatLoginPanel';
import { ChatSignIn } from './ChatSignIn';
import { CredentialFields, CredentialHint, CredentialPermissions, type FieldErrors } from './CredentialFields';
import styles from './CredentialStore.module.css';

type Action = 'Save' | 'Test' | 'Clear';
type NewKey = { valid: boolean; setBusy: (busy: boolean) => void };

// The credential API returns validation messages as text. Leave unrecognised failures on the form.
function rejectedField(entry: CredentialEntry, message: string): CredentialFieldName | undefined {
    const field = entry.fields.find(field => message === field.message || message === `Enter ${field.label}.` || message === `Check ${field.label}.`);
    if (field) return field.name;
    if (message.startsWith('Enter an HTTP or HTTPS URL')) return 'url';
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
    const configured = !!(entry.hasSecret || entry.user || entry.url);
    const dirty = Object.keys(patch).length > 0;
    const status = entry.readOnly ? 'Set at launch' : entry.tested ? 'Tested successfully'
        : !configured ? 'Not configured' : entry.test ? 'Untested' : 'Configured';

    function update(change: CredentialPatch) {
        setPatch(previous => {
            const next = { ...previous, ...change };
            for (const { name } of entry.fields) {
                if (next[name] === (name === 'secret' ? '' : entry[name] ?? '')) delete next[name];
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
            const updated = action === 'Save' ? await client.saveCredential(entry.id, patch)
                : action === 'Test' ? await client.testCredential(entry.id) : await client.clearCredential(entry.id);
            onChanged(updated);
            setPatch({});
        } catch (cause) {
            if (action === 'Clear') throw cause; // The confirmation stays open for a retry.
            const message = (cause instanceof Error ? cause.message : String(cause)).trim();
            const field = action === 'Save' && rejectedField(entry, message);
            if (field) invalid(field, message); else setError(message);
            setOpen?.(true);
        } finally {
            await refresh();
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
        items.push({ key: 'clear', label: 'Clear saved values', icon: <DeleteOutlined aria-hidden />, danger: true,
            onClick: () => confirm({ title: `Clear the saved values for ${entry.name}?`, confirmText: 'Clear',
                onConfirm: () => change('Clear') }) });
    }
    const edit = { entry, patch, update, disabled: !!busy };
    const detail = <>
        {entry.description && <p>{entry.description}</p>}
        {entry.readOnly ? entry.url && <span>{entry.url}</span> :
            <form ref={form} className={styles.form} onSubmit={event => { event.preventDefault(); void change('Save'); }}>
                <CredentialFields {...edit} errors={fieldErrors} onInvalid={invalid} />
                <div className={styles.actions}>
                    <CredentialPermissions {...edit} />
                    {procedure?.kind === 'code' && <ChatLoginPanel standalone disabled={!!busy} status={null} onSignedIn={signedIn} />}
                    {procedure?.kind === 'device' && procedure.harness && <ChatSignIn compact disabled={!!busy} harness={procedure.harness} label={procedure.harness}
                        login={{ enabled: true, methods: procedure.methods ?? [] }} onSignedIn={signedIn} />}
                    <CredentialHint label={busy === 'Save' ? 'Saving changes' : 'Save'}>
                        <span className={styles.save}><Button size="small" type="primary" htmlType="submit" icon={<SaveOutlined />} aria-label="Save"
                            disabled={!dirty || !!busy || newKey?.valid === false} loading={busy === 'Save'} /></span>
                    </CredentialHint>
                </div>
                {error && <Alert type="error" role="alert" showIcon title={error} />}
            </form>}
        {!newKey && <footer><code>{entry.id}</code>
            {entry.scope && <span>{entry.scope === 'shared' ? 'Shared across projects' : 'Local to this project'}</span>}
        </footer>}
    </>;
    if (newKey) return <section className={styles.draft} aria-label={entry.name}>{detail}</section>;

    const help = entry.readOnly ? <>The worker received these settings <strong>at startup</strong>.</>
        : status === 'Untested' && <>Choose <strong>Test connection</strong> in the entry menu to check the saved settings.</>;
    return <CardListItem name={entry.name} expanded={open} onToggle={setOpen && (() => setOpen(!open))} toggleRef={focusSummary}
        hint={help && <><strong>{status}</strong>: {help}</>}
        status={<span className={styles.status} data-tested={entry.tested && !entry.readOnly || undefined} aria-live="polite">
            {entry.readOnly ? <LockOutlined aria-hidden /> : entry.tested && <CheckCircleOutlined aria-hidden />}{status}
        </span>}
        menuItems={items} menuDisabled={!!busy} menuBusyLabel={busy === 'Test' ? 'Testing connection' : busy === 'Clear' ? 'Clearing values' : undefined}>
        {detail}
    </CardListItem>;
}
