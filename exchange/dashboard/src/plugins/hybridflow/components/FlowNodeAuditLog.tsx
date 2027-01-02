import React, { useEffect, useMemo, useState } from 'react';
import { AsyncList } from '@kiao-dashboard-core';
import { localizeDateTimes } from '@kiao-dashboard-kit/date-time';
import { useHybridflowClient } from '../service';
import styles from '../Hybridflow.module.css';

const formatAuditLog = (log: string): string => {
    const time = new Intl.DateTimeFormat(undefined, {
        year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
        timeZoneName: 'shortOffset',
    });
    return localizeDateTimes(log, time.format);
};

export const FlowNodeAuditLog: React.FC<{ id: string; revision?: number }> = ({ id, revision }) => {
    const client = useHybridflowClient();
    const [log, setLog] = useState<string | null>(null);
    const [error, setError] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const displayedLog = useMemo(() => log && formatAuditLog(log), [log]);

    useEffect(() => {
        if (!client) return;
        const request = new AbortController();
        setError(false);
        void client.flowNodeAuditLog(id, request.signal).then(
            text => { if (!request.signal.aborted) setLog(text); },
            () => { if (!request.signal.aborted) setError(true); },
        );
        return () => request.abort();
    }, [client, id, revision, attempt]);

    return <>
        <AsyncList
            loading={!!client && log === null}
            loadingLabel="Reading audit log"
            error={(!client || error) && 'Could not read the audit log.'}
            onRetry={client ? () => setAttempt(previous => previous + 1) : undefined}
            empty={log === '' && 'No status changes recorded.'}
        />
        {displayedLog && <pre className={styles.auditLog}>{displayedLog}</pre>}
    </>;
};
