import { useEffect, useId, useState } from 'react';
import { Button, Select } from 'antd';
import type { ScriptType } from '../flowNodeSystemScript';
import { CONTAINER_PROFILES_CHANGED_EVENT, Tooltip, useWorkerClient } from '@kiao-dashboard-core';
import styles from '../Hybridflow.module.css';

interface Props {
    value?: string;
    scriptType?: ScriptType;
    disabled?: boolean;
    harnesses?: string[];
    onAvailability?: (profiles: Record<string, string[]>) => void;
    onChange: (value: string) => void;
    inherit?: { profile: string; onSelect: () => void };
}

const INHERIT = ':inherit';

export function ContainerProfileSelect({ value, scriptType, disabled, harnesses, onAvailability, onChange, inherit }: Props) {
    const id = useId();
    const client = useWorkerClient();
    const [profiles, setProfiles] = useState<string[]>([]);
    const [loading, setLoading] = useState(true);
    const [attempt, setAttempt] = useState(0);
    const [profileError, setProfileError] = useState('');
    const harnessKey = harnesses?.join(',');
    useEffect(() => {
        let reader: AbortController | undefined;
        function refresh() {
            reader?.abort();
            setLoading(true);
            const request = new AbortController();
            reader = request;
            const requested = harnessKey === undefined ? [''] : harnessKey.split(',').filter(Boolean);
            Promise.all(requested.map(async name =>
                [name, await client.getContainerProfiles(request.signal, name || undefined)] as const,
            )).then(entries => {
                if (request.signal.aborted) return;
                setProfiles([...new Set(entries.flatMap(([, ids]) => ids))].sort());
                onAvailability?.(Object.fromEntries(entries));
                setProfileError('');
            }).catch(() => {
                if (!request.signal.aborted) setProfileError('Could not read the worker’s container profiles.');
            }).finally(() => {
                if (!request.signal.aborted) setLoading(false);
            });
        }
        refresh();
        window.addEventListener(CONTAINER_PROFILES_CHANGED_EVENT, refresh);
        return () => {
            reader?.abort();
            window.removeEventListener(CONTAINER_PROFILES_CHANGED_EVENT, refresh);
        };
    }, [client, harnessKey, onAvailability, attempt]);
    const options = [
        ...(inherit ? [{ value: INHERIT, label: `Card profile · ${inherit.profile || 'Worker host'}` }] : []),
        { value: '', label: 'Worker host' },
        ...(value && !profiles.includes(value) ? [{ value, label: loading ? value : `${value} (unavailable)`, disabled: true }] : []),
        ...profiles.map(profile => ({ value: profile, label: profile })),
    ];
    const help = scriptType === 'python'
        ? <>Choose the <strong>Python environment</strong> that provides python3 and your packages.</>
        : scriptType === 'nodejs' ? <>Choose an environment with <strong>Node.js</strong> and your dependencies.</>
            : <>Choose the worker host or a container with the tools you need.</>;
    return (<>
        {!scriptType && <label htmlFor={`${id}-profile`}>Execution profile</label>}
        <Tooltip title={<><strong>Execution profile</strong>: {help}</>} trigger={['hover', 'focus']}>
            <Select size="small" className={styles.executionProfileSelect} id={`${id}-profile`} aria-label="Execution profile"
                loading={loading} aria-busy={loading} popupMatchSelectWidth={false}
                disabled={disabled} value={value ?? (inherit ? INHERIT : '')} options={options.map(option => ({ ...option, title: '' }))}
                onChange={next => next === INHERIT ? inherit?.onSelect() : onChange(next)} />
        </Tooltip>
        {profileError && <span role="alert">{profileError} <Button type="link" size="small" loading={loading}
            onClick={() => setAttempt(n => n + 1)}>Retry</Button></span>}
    </>);
}
