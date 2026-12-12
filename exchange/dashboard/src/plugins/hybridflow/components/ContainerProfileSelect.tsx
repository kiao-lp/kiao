import { useEffect, useId, useState } from 'react';
import { Select } from 'antd';
import { CONTAINER_PROFILES_CHANGED_EVENT, useWorkerClient } from '@kiao-dashboard-core';
import styles from '../Hybridflow.module.css';

interface Props {
    value?: string;
    disabled?: boolean;
    harnesses?: string[];
    onAvailability?: (profiles: Record<string, string[]>) => void;
    onChange: (value: string) => void;
}

export function ContainerProfileSelect({ value, disabled, harnesses, onAvailability, onChange }: Props) {
    const id = useId();
    const client = useWorkerClient();
    const [profiles, setProfiles] = useState<string[]>([]);
    const [profileError, setProfileError] = useState('');
    const harnessKey = harnesses?.join(',');
    useEffect(() => {
        let reader: AbortController | undefined;
        function refresh() {
            reader?.abort();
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
            });
        }
        refresh();
        window.addEventListener(CONTAINER_PROFILES_CHANGED_EVENT, refresh);
        return () => {
            reader?.abort();
            window.removeEventListener(CONTAINER_PROFILES_CHANGED_EVENT, refresh);
        };
    }, [client, harnessKey, onAvailability]);
    const options = [
        { value: '', label: 'Worker host' },
        ...(value && !profiles.includes(value) ? [{ value, label: `${value} (unavailable)`, disabled: true }] : []),
        ...profiles.map(profile => ({ value: profile, label: profile })),
    ];
    return (<>
        <label htmlFor={`${id}-profile`}>Execution profile</label>
        <Select size="small" className={styles.executionProfileSelect} id={`${id}-profile`} aria-label="Execution profile"
            disabled={disabled} value={value ?? ''} options={options} onChange={onChange} />
        {profileError && <span role="alert">{profileError}</span>}
    </>);
}
