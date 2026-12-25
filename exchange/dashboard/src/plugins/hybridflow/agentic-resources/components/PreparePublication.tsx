import { useEffect, useRef, useState } from 'react';
import { CheckCircleOutlined, CloudDownloadOutlined } from '@ant-design/icons';
import { Alert, Button } from 'antd';
import type { PublicationPackage } from 'kiao-worker';
import { ResourceError, type ResourceClient } from '../Client';
import type { AgentVersionDto } from '../types';
import { PackageStatus } from './PackageStatus';
import styles from './PackageEditor.module.css';

interface Props {
    client: ResourceClient;
    target: PublicationPackage;
    disabled?: boolean;
    publication?: AgentVersionDto;
    onChecked?: () => Promise<void>;
    onClear?: () => Promise<void>;
}

export function PreparePublication({ client, target, disabled, publication, onChecked, onClear }: Props) {
    const [result, setResult] = useState<'ready' | AgentVersionDto['packageProblem']>();
    const [pending, setPending] = useState<'prepare' | 'clear'>();
    const [clearError, setClearError] = useState<string>();
    const running = useRef(false);
    const previousProblem = publication?.packageProblem;
    useEffect(() => {
        setResult(undefined);
        setClearError(undefined);
    }, [previousProblem?.message, previousProblem?.needsNewPublication, previousProblem?.recorded, publication?.packageCached]);

    const run = async (action: 'prepare' | 'clear', execute: () => Promise<void>) => {
        if (running.current) return;
        running.current = true;
        setPending(action);
        setClearError(undefined);
        try {
            await execute();
        } finally {
            running.current = false;
            setPending(undefined);
        }
    };
    const prepare = () => run('prepare', async () => {
        try {
            await client.preparePublication(target.agentId, target.commit);
            setResult('ready');
        } catch (cause) {
            setResult({ message: cause instanceof Error ? cause.message : String(cause),
                needsNewPublication: cause instanceof ResourceError && (cause.status === 400 || cause.status === 404) });
        } finally {
            await onChecked?.();
        }
    });
    const clear = () => run('clear', async () => {
        try {
            await onClear?.();
            setResult(undefined);
        } catch (cause) {
            setClearError(cause instanceof Error ? cause.message : String(cause));
        }
    });

    if (result === 'ready' && !publication) {
        return <span role="status">{target.label} is ready. You can retry the task or resend your message.</span>;
    }
    const problem = result === 'ready' ? undefined : result ?? previousProblem;
    if (!problem && (result === 'ready' || publication?.packageCached)) {
        return <PackageStatus icon={<CheckCircleOutlined aria-hidden />} label="Cached" title="Resource manager cache">
            <strong>{target.label}</strong> is prepared in the resource manager’s cache.
        </PackageStatus>;
    }

    const button = <Button size="small" disabled={disabled || !!pending} loading={pending === 'prepare'}
        onClick={() => void prepare()}>{pending === 'prepare' ? 'Preparing' : 'Prepare'} dependencies for {target.label}</Button>;
    if (problem) {
        const canClear = !!onClear && (!!result || !!previousProblem?.recorded);
        // A missing lock is a property of the release, even after clearing an attempt.
        if (publication && !publication.lockDigest && !canClear) {
            return <span className={`${styles.meta} ${styles.statusMessage}`} role="status">{problem.message}</span>;
        }
        return <Alert type="error" showIcon className={styles.statusMessage}
            title={publication ? `Last preparation of ${target.label} failed` : `${target.label} could not be prepared`}
            description={<>{problem.message}{clearError && <p role="status">{clearError}</p>}</>}
            action={<div className={styles.row}>
                {!problem.needsNewPublication && button}
                {canClear && <Button size="small" disabled={disabled || !!pending} loading={pending === 'clear'}
                    onClick={() => void clear()}>Clear message</Button>}
            </div>} />;
    }
    return publication ? <>
        <PackageStatus icon={<CloudDownloadOutlined aria-hidden />} label="On demand" title="Package preparation">
            The resource manager prepares this version <strong>when needed</strong>.
        </PackageStatus>
        {button}
    </> : button;
}
