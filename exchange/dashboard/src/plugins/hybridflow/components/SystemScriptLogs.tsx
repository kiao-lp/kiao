import React, { useEffect, useState } from 'react';
import { Alert, Button, Modal, Spin } from 'antd';
import { useWorkerClient } from '@kiao-dashboard-core';
import { useRunners } from '../Runners-ctx';
import type { HarnessChainRun, SystemScriptLog } from 'kiao-worker';
import { useTerminalSessions } from '../terminals/TerminalSessions';
import styles from './HybridflowPanel.module.css';

const resultText = (log: SystemScriptLog) => {
    switch (log.result) {
        case 'exited': return `Exit code ${log.exitCode}`;
        case 'cancelled': return 'Cancelled';
        case 'timed-out': return 'Timed out';
        case 'failed': return 'Execution failed';
    }
};

interface Props {
    run: HarnessChainRun;
    onClose: () => void;
}

export const SystemScriptLogs: React.FC<Props> = ({ run, onClose }) => {
    const client = useWorkerClient();
    const { runners } = useRunners();
    const { sessions, open } = useTerminalSessions();
    const [logs, setLogs] = useState<SystemScriptLog[] | null>(null);
    const [error, setError] = useState('');
    const { id, documentAt, endedAt, startedAt } = run;
    useEffect(() => {
        const request = new AbortController();
        client.getSystemScriptLogs(id, request.signal).then(entries => {
            if (request.signal.aborted) return;
            setError('');
            setLogs(entries);
        }).catch((err: unknown) => {
            if (!request.signal.aborted) setError(err instanceof Error ? err.message : 'Could not read the script logs.');
        });
        return () => request.abort();
    }, [client, id, documentAt, endedAt, startedAt]);

    return (
        <Modal open title={`Script logs for ${run.name}`} onCancel={onClose} footer={null} width={720}>
            {error && <Alert type="error" message={error} />}
            {!error && !logs && <Spin />}
            {logs?.length === 0 && <p>Script output appears when an attempt ends.</p>}
            {logs?.map((log, index) => {
                const runner = runners.find(item => item.id === log.runnerId)?.name ?? log.runnerId;
                const session = sessions.find(item => item.id === log.terminalId);
                return (
                    <section key={`${log.at}-${index}`}>
                        <h3>{run.flowNodes?.find(node => node.id === log.flowNode)?.title || log.flowNode}</h3>
                        <p>{runner && <>{runner} · </>}{resultText(log)} · {new Date(log.at).toLocaleString()}</p>
                        {session && <Button size="small" onClick={() => { onClose(); open(session); }}>Open terminal</Button>}
                        {log.error && <p>{log.error}</p>}
                        {log.stdout && <><strong>Standard output{log.stdoutTruncated ? ' (truncated)' : ''}</strong>
                            <pre className={styles.scriptOutput}>{log.stdout}</pre></>}
                        {log.stderr && <><strong>Standard error{log.stderrTruncated ? ' (truncated)' : ''}</strong>
                            <pre className={styles.scriptOutput}>{log.stderr}</pre></>}
                    </section>
                );
            })}
        </Modal>
    );
};
