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
    const refresh = useCallback(async (initial = false) => {
        const read = ++latestRead.current;
        setReading(true);
        try {
            if (initial) {
                const local = await client.credentials({ local: true });
                if (read !== latestRead.current) return;
                setCatalog(local);
            }
            const next = await client.credentials();
            if (read !== latestRead.current) return;
            setCatalog(next);
            setError([...(next.discoveryWarnings ?? []), next.connectionError].filter(Boolean).join(' '));
        } catch (cause) {
            if (read !== latestRead.current) return;
            setError(cause instanceof Error ? cause.message : String(cause));
            // Keep the forms and their drafts usable, but a failed refresh can't
            // confirm the previous publication or profile is still present.
            const unverified = (entry: CredentialEntry): CredentialEntry => ({
                ...entry, demand: 'unknown', requesters: undefined, unavailableSources: undefined,
            });
            setCatalog(current => current && ({
                ...current, entries: current.entries.map(unverified), available: current.available?.map(unverified),
                templates: current.templates.map(item => item.connection ? unverified(item) : item),
            }));
        } finally {
            if (read === latestRead.current) setReading(false);
        }
    }, [client]);
    useEffect(() => {
        void refresh(true);
        const reload = () => void refresh();
        window.addEventListener(TOOLBOX_CHANGED_EVENT, reload);
        return () => {
            latestRead.current++;
            window.removeEventListener(TOOLBOX_CHANGED_EVENT, reload);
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

    function applyEntry(entry: CredentialEntry, previousId = entry.id) {
        setCatalog(current => {
            if (!current) return current;
            // Replace the setup form immediately, even while discovery is refreshing.
            const entries = [...current.entries];
            const index = entries.findIndex(item => item.id === previousId || item.id === entry.id);
            // Mutations don't rediscover remote sources. Retain the catalogue
            // metadata until refresh, preferring site-specific creation results.
            const previous = entries[index] ?? current.available?.find(item => item.id === entry.id)
                ?? current.templates.find(item => item.id === previousId);
            const updated = {
                ...entry, demand: previous?.demand, unavailableSources: previous?.unavailableSources,
                requesters: entry.requesters ?? previous?.requesters,
                name: entry.connection && previous?.id === entry.id ? previous.name : entry.name,
            };
            if (index < 0) entries.push(updated);
            else entries[index] = updated;
            return { ...current, entries, available: current.available?.filter(item => item.id !== entry.id) };
        });
    }

    function created(entry: CredentialEntry) {
        focusEntry.current = entry.id;
        expand(entry.id, true);
        applyEntry(entry, family);
        setAdding(false);
        setFamily('');
        setName('');
    }

    const choices = [...(catalog?.templates ?? []), ...(catalog?.available ?? [])];
    const template = catalog?.templates.find(item => item.id === family);
    // Discovery can turn a setup choice into a request while its form is being filled.
    const pending = catalog?.entries.find(item => item.id === family && !item.connection && !item.hasSecret);
    if (pending) choices.push(pending);
    const fixed = pending ?? catalog?.available?.find(item => item.id === family);
    const selected = template ?? fixed;
    const id = template && template.id + name;
    const duplicate = catalog?.entries.some(item => template?.connection
        ? !!name && item.connection?.name === name : item.id === id);
    const nameError = name && !keyName.test(name) ? 'Start with a letter or number. Use up to 96 letters, numbers, dots, dashes or underscores.'
        : duplicate ? 'A key with this name already exists.' : '';
    return <div data-browser-private="" className={styles.panel} style={{ '--credential-error': token.colorErrorText, '--credential-success': token.colorSuccessText } as CSSProperties}>
        <CentralPanelControls caption="Credential Store">
            <IconButton tooltip label={reading ? 'Loading connections' : 'Refresh connections'} icon={<ReloadOutlined />}
                disabled={reading} loading={reading} onClick={() => void refresh()} />
            {!!choices.length && <IconButton className={styles.addButton} tooltip label="Add credential" icon={<PlusOutlined />} disabled={creating}
                aria-expanded={adding} aria-controls={composerId} onClick={() => setAdding(!adding)} />}
        </CentralPanelControls>
        {error && <Alert type="error" role="alert" showIcon title={error} action={<IconButton label="Retry" tooltip icon={<ReloadOutlined />}
            disabled={reading} loading={reading} onClick={() => void refresh()} />} />}
        {!catalog && !error && <Spin aria-label="Loading credentials" />}
        {catalog && <>
            {catalog.manifestError && <Alert type="error" role="alert" showIcon title={catalog.manifestError} />}
            {!!choices.length && <div id={composerId} hidden={!adding} className={styles.composer} role="group" aria-label="Add credential">
                <div className={`${styles.fields} kiao-compact-form`}>
                    <div className={styles.field}>
                        <label htmlFor={typeId}>Key type</label>
                        <CredentialHint label="Key type" required><span className={styles.inputTarget}>
                            <Select id={typeId} ref={select} size="small" aria-required disabled={creating} value={selected?.id ?? null}
                                placeholder="Select a key type" onChange={setFamily} popupMatchSelectWidth={false}
                                options={choices.map(item => ({ value: item.id, label: item.name.replace(/ · $/, ''), title: '' }))} />
                        </span></CredentialHint>
                    </div>
                    {template && <div className={styles.field}>
                        <label htmlFor={nameId}>Key name</label>
                        <CredentialHint label="Key name" required><span className={styles.inputTarget}>
                            <Input id={nameId} size="small" required disabled={creating} value={name}
                                status={nameError ? 'error' : undefined}
                                aria-invalid={!!nameError} aria-describedby={nameError ? composerId + '-error' : undefined}
                                onChange={event => setName(event.target.value)} autoComplete="off" spellCheck={false} />
                        </span></CredentialHint>
                        {nameError && <div className={styles.fieldError} id={composerId + '-error'} role="alert">{nameError}</div>}
                    </div>}
                </div>
                {selected && <CredentialEditor key={selected.id} entry={fixed ?? { ...selected, id: selected.id + name, name: selected.name + name }}
                    open refresh={refresh} onChanged={created} newKey={{ valid: !!fixed || (!!name && !nameError), setBusy: setCreating }} />}
            </div>}
            {!catalog.entries.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No credentials required" />}
            <CardList label="Credentials">{catalog.entries.map(entry => adding && entry === pending ? null : <CredentialEditor key={entry.id} entry={entry}
                open={expanded.has(entry.id)} setOpen={open => expand(entry.id, open)} refresh={refresh}
                onChanged={updated => {
                    if (entry.id !== updated.id) {
                        focusEntry.current = updated.id;
                        expand(updated.id, true);
                        expand(entry.id, false);
                    }
                    applyEntry(updated, entry.id);
                }}
                focusSummary={button => { if (button && focusEntry.current === entry.id) { focusEntry.current = ''; requestAnimationFrame(() => button.focus()); } }}
                procedure={entry.acquire ? catalog.procedures[entry.acquire] : undefined} />)}</CardList>
        </>}
    </div>;
}
