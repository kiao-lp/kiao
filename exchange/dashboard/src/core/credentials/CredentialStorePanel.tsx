import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { Alert, Empty, Input, Select, Spin, theme, type RefSelectProps } from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import type { CredentialCatalog, CredentialEntry } from 'kiao-worker';
import { CentralPanelControls } from '../dashboard-ui/documents/CentralStack-ctx';
import { useWorkerClient } from '../files/service/ui';
import { TOOLBOX_CHANGED_EVENT } from '../toolbox/events';
import { IconButton } from '../ui-foundation/toolbar/IconButton';
import { CardList } from '../ui-foundation/layout/CardList';
import { CredentialEditor } from './CredentialEditor';
import { CredentialHint } from './CredentialFields';
import styles from './CredentialStore.module.css';

const keyName = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/;

export function CredentialStorePanel() {
    const client = useWorkerClient();
    const { token } = theme.useToken();
    const [catalog, setCatalog] = useState<CredentialCatalog>();
    const [error, setError] = useState('');
    const [reading, setReading] = useState(false);
    const [expanded, setExpanded] = useState(new Set<string>());
    const [adding, setAdding] = useState(false);
    const [creating, setCreating] = useState(false);
    const [family, setFamily] = useState('');
    const [name, setName] = useState('');
    const latestRead = useRef(0);
    const focusEntry = useRef('');
    const select = useRef<RefSelectProps>(null);
    const composerId = useId();
    const typeId = composerId + '-type';
    const nameId = composerId + '-name';
    const refresh = useCallback(async () => {
        const read = ++latestRead.current;
        setReading(true);
        try {
            const next = await client.credentials();
            if (read !== latestRead.current) return;
            setCatalog(next);
            setError('');
        } catch (cause) {
            if (read === latestRead.current) setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
            if (read === latestRead.current) setReading(false);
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
    useEffect(() => { if (adding) select.current?.focus(); }, [adding]);

    function expand(id: string, open: boolean) {
        setExpanded(current => {
            const next = new Set(current);
            if (open) next.add(id); else next.delete(id);
            return next;
        });
    }

    function applyEntry(entry: CredentialEntry) {
        setCatalog(current => {
            if (!current) return current;
            const exists = current.entries.some(item => item.id === entry.id);
            const entries = exists ? current.entries.map(item => item.id === entry.id ? entry : item) : [...current.entries, entry];
            return { ...current, entries };
        });
    }

    function created(entry: CredentialEntry) {
        focusEntry.current = entry.id;
        expand(entry.id, true);
        applyEntry(entry);
        setAdding(false);
        setFamily('');
        setName('');
    }

    const template = catalog?.templates.find(item => item.id === family);
    const id = template && template.id + name;
    const duplicate = catalog?.entries.some(item => item.id === id);
    const nameError = name && !keyName.test(name) ? 'Start with a letter or number. Use up to 96 letters, numbers, dots, dashes or underscores.'
        : duplicate ? 'A key with this name already exists.' : '';
    return <div className={styles.panel} style={{ '--credential-error': token.colorErrorText, '--credential-success': token.colorSuccessText } as CSSProperties}>
        <CentralPanelControls>
            <span className={styles.caption}>Credential Store</span>
            {!!catalog?.templates.length && <IconButton className={styles.addButton} tooltip label="Add a named key" icon={<PlusOutlined />} disabled={creating}
                aria-expanded={adding} aria-controls={composerId} onClick={() => setAdding(!adding)} />}
        </CentralPanelControls>
        {error && <Alert type="error" role="alert" showIcon title={error} action={<IconButton label="Retry" tooltip icon={<ReloadOutlined />}
            disabled={reading} loading={reading} onClick={() => void refresh()} />} />}
        {!catalog && !error && <Spin aria-label="Loading credentials" />}
        {catalog && <>
            {catalog.manifestError && <Alert type="error" role="alert" showIcon title={catalog.manifestError} />}
            {!!catalog.templates.length && <div id={composerId} hidden={!adding} className={styles.composer} role="group" aria-label="Add a named key">
                <div className={`${styles.fields} kiao-compact-form`}>
                    <div className={styles.field}>
                        <label htmlFor={typeId}>Key type</label>
                        <CredentialHint label="Key type" required><span className={styles.inputTarget}>
                            <Select id={typeId} ref={select} size="small" aria-required disabled={creating} value={template?.id ?? null}
                                placeholder="Select a key type" onChange={setFamily}
                                options={catalog.templates.map(item => ({ value: item.id, label: item.name.replace(/ · $/, ''), title: '' }))} />
                        </span></CredentialHint>
                    </div>
                    <div className={styles.field}>
                        <label htmlFor={nameId}>Key name</label>
                        <CredentialHint label="Key name" required><span className={styles.inputTarget}>
                            <Input id={nameId} size="small" required disabled={creating} value={name}
                                status={nameError ? 'error' : undefined}
                                aria-invalid={!!nameError} aria-describedby={nameError ? composerId + '-error' : undefined}
                                onChange={event => setName(event.target.value)} autoComplete="off" spellCheck={false} />
                        </span></CredentialHint>
                        {nameError && <div className={styles.fieldError} id={composerId + '-error'} role="alert">{nameError}</div>}
                    </div>
                </div>
                {template && <CredentialEditor key={template.id} entry={{ ...template, id: template.id + name, name: template.name + name }}
                    open refresh={refresh} onChanged={created} newKey={{ valid: !!name && !nameError, setBusy: setCreating }} />}
            </div>}
            {!catalog.entries.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No credentials required" />}
            <CardList label="Credentials">{catalog.entries.map(entry => <CredentialEditor key={entry.id} entry={entry}
                open={expanded.has(entry.id)} setOpen={open => expand(entry.id, open)} refresh={refresh}
                onChanged={applyEntry}
                focusSummary={button => { if (button && focusEntry.current === entry.id) { focusEntry.current = ''; button.focus(); } }}
                procedure={entry.acquire ? catalog.procedures[entry.acquire] : undefined} />)}</CardList>
        </>}
    </div>;
}
