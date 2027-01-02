import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Empty } from 'antd';
import {
    ClockCircleOutlined, DeleteOutlined, DownOutlined, FileTextOutlined, LoadingOutlined, MessageOutlined,
    PauseCircleOutlined, PlayCircleOutlined, ReloadOutlined, RightOutlined, StopOutlined,
} from '@ant-design/icons';
import { IconButton, useNavigation } from '@kiao-dashboard-core';
import { useRunners } from '../Runners-ctx';
import type { HarnessChainRun, HarnessChainRunFlowNode } from 'kiao-worker';
import { useChatChainRuns } from '../conversations/ChatChainRuns-ctx';
import { useShowChat } from '../conversations/ChatShow-ctx';
import { readStatus, STATUS_LABELS } from '../flowNodeStatus';
import { retryClock } from '../usePlayFlowNode';
import { boardUrl } from '../boardRoute';
import { useBoardsCatalog } from '../BoardsCatalog-ctx';
import hybridflowStyles from '../Hybridflow.module.css';
import { SystemScriptLogs } from './SystemScriptLogs';
import styles from './HybridflowPanel.module.css';

/** Chain runs tree. */

/** State labels; `ended` uses the ending text instead. */
const STATE_WORDS: Record<string, string> = {
    playing: 'Playing',
    compacting: 'Shortening the chat',
    queued: 'Waiting for the flow node',
    waiting: 'Waiting to try again',
    refreshing: 'Held by the usage limit',
    scheduled: 'Scheduled',
    polling: 'Waiting for the event condition',
    stopping: 'Stopping after this node',
    suspended: 'Stopped in its chat',
    ended: 'Ended',
};

/** Icon for run state. */
const stateGlyph = (state: string): React.ReactNode => {
    switch (state) {
        case 'playing':
        case 'compacting':
            return <LoadingOutlined />;
        case 'queued':
        case 'waiting':
        case 'refreshing':
        case 'scheduled':
        case 'polling':
            return <ClockCircleOutlined />;
        case 'stopping':
            return <StopOutlined />;
        case 'suspended':
            return <PauseCircleOutlined />;
        default:
            return <PlayCircleOutlined />;
    }
};

/** The second line of a run's row: what it is doing, and when it goes back in where it is waiting. */
const runNote = (run: HarnessChainRun): string => {
    if (run.state === 'ended') return run.ending || 'Ended';
    if (run.state === 'scheduled' && run.retryAt) return `Next trigger · ${retryClock(run.retryAt)}`;
    const words = STATE_WORDS[run.state] ?? run.state;
    if ((run.state === 'waiting' || run.state === 'refreshing') && run.retryAt) {
        return `${words} — back at ${retryClock(run.retryAt)}`;
    }
    return words;
};

const FlowNodeRow: React.FC<{ flowNode: HarnessChainRunFlowNode }> = ({ flowNode }) => {
    const gone = !flowNode.status;
    const status = readStatus(flowNode.status);
    return (
        <div
            className={`cms-nav-tree-row ${styles.flowNodeRow}`}
            style={{ paddingLeft: 4 + 16 }}
            role="treeitem"
            aria-level={2}
            data-testid={`chain-run-flow-node-${flowNode.id}`}
            data-current={flowNode.current || undefined}
        >
            <span className="cms-nav-tree-switcher" aria-hidden="true">
                {flowNode.current ? <RightOutlined /> : null}
            </span>
            <span className={`cms-nav-tree-label ${styles.flowNodeTitle}`} title={flowNode.title || 'Untitled'}>
                {flowNode.title || 'Untitled'}
            </span>
            <span
                className={`${styles.flowNodeStatus} ${hybridflowStyles.statusTone}`}
                data-status={gone ? undefined : status}
                data-testid={`chain-run-flow-node-status-${flowNode.id}`}
            >
                {gone ? 'Off the board' : STATUS_LABELS[status]}
            </span>
        </div>
    );
};

interface RunRowProps {
    run: HarnessChainRun;
    boardSlug?: string;
    expanded: boolean;
    onToggle: () => void;
}

const RunRow: React.FC<RunRowProps> = ({ run, boardSlug, expanded, onToggle }) => {
    const { stop, resume, restart, forget } = useChatChainRuns();
    const showChat = useShowChat();
    const nav = useNavigation();
    const { runners } = useRunners();
    const runnerName = runners.find(item => item.id === run.runnerId)?.name ?? run.runnerId;
    const boardLabel = boardSlug ?? run.path;
    const boardAddress = boardSlug ?? run.boardId ?? run.path;
    const [logsOpen, setLogsOpen] = useState(false);
    const flowNodes = run.flowNodes ?? [];
    const live = run.state !== 'ended';
    const runningScript = flowNodes.some(node => node.type === 'system-script' && node.id === run.flowNodeId);
    const hasScriptLogs = runningScript || flowNodes.some(node => node.type === 'system-script' && node.played);

    return (
        <>
            <div
                className={`cms-nav-tree-row ${styles.runRow}`}
                style={{ paddingLeft: 4 }}
                role="treeitem"
                aria-level={1}
                aria-expanded={flowNodes.length > 0 ? expanded : undefined}
                data-testid={`chain-run-${run.id}`}
                data-state={run.state}
            >
                <span
                    className="cms-nav-tree-switcher"
                    onClick={flowNodes.length ? onToggle : undefined}
                    data-testid={`chain-run-toggle-${run.id}`}
                    aria-hidden={flowNodes.length === 0}
                >
                    {flowNodes.length > 0 && (expanded ? <DownOutlined /> : <RightOutlined />)}
                </span>
                <span className={styles.runGlyph} data-state={run.state} aria-hidden="true">
                    {stateGlyph(run.state)}
                </span>

                <span
                    className={`cms-nav-tree-label ${styles.runName}`}
                    title={`${run.name} — ${boardLabel}`}
                    onClick={() => nav.open(boardUrl(boardAddress))}
                    data-testid={`chain-run-open-${run.id}`}
                >
                    <span className={styles.runTitle}>{run.name}</span>
                    {runnerName && <span className={styles.runnerName}>Runner · {runnerName}</span>}
                    <span className={styles.runNote} data-state={run.state} data-expanded={expanded}>
                        {runningScript && run.state === 'stopping' ? 'Cancelling the script' : runNote(run)}
                    </span>
                </span>
                <span className={styles.runActions}>
                    {hasScriptLogs && (
                        <IconButton label={`Script logs for ${run.name}`} tooltip={<strong>Script logs</strong>} icon={<FileTextOutlined />}
                            onClick={() => setLogsOpen(true)} />
                    )}
                    {run.chat && !run.remoteRunId && (
                        <IconButton
                            label={`Open the chat of ${run.name}`}
                            tooltip={<strong>Open conversation</strong>}
                            icon={<MessageOutlined />}
                            data-testid={`chain-run-chat-${run.id}`}
                            onClick={() => showChat(run.chat)}
                        />
                    )}
                    {run.state === 'suspended' && (
                        <IconButton
                            label={`Resume ${run.name}`}
                            tooltip={<>
                                <strong>Resume</strong>: Play the <strong>node where the run stopped</strong> again in the same conversation.
                            </>}
                            icon={<PlayCircleOutlined />}
                            data-testid={`chain-run-resume-${run.id}`}
                            onClick={() => resume(run.id)}
                        />
                    )}
                    {live && (
                        <IconButton
                            label={`Stop ${run.name}`}
                            tooltip={<><strong>Stop</strong>: {runningScript ? 'Cancel the script on the active runner.'
                                : 'Cancel waits and stop after the current turn.'}</>}
                            icon={<StopOutlined />}
                            data-testid={`chain-run-stop-${run.id}`}
                            onClick={() => stop(run.id)}
                        />
                    )}
                    {!live && (
                        <>
                            <IconButton
                                label={`Restart ${run.name}`}
                                tooltip={<>
                                    <strong>Restart</strong>: Start the run again from its <strong>original node</strong>.
                                </>}
                                icon={<ReloadOutlined />}
                                data-testid={`chain-run-restart-${run.id}`}
                                onClick={() => restart(run.id)}
                            />
                            <IconButton
                                label={`Forget ${run.name}`}
                                icon={<DeleteOutlined />}
                                data-testid={`chain-run-forget-${run.id}`}
                                onClick={() => forget(run.id)}
                            />
                        </>
                    )}
                </span>
            </div>
            <div className={styles.runBoard} style={{ paddingLeft: 24 }} aria-hidden="true">
                {boardLabel}
            </div>
            {expanded && flowNodes.map(flowNode => <FlowNodeRow key={flowNode.id} flowNode={flowNode} />)}
            {logsOpen && <SystemScriptLogs run={run} onClose={() => setLogsOpen(false)} />}
        </>
    );
};

export const HybridflowPanel: React.FC = () => {
    const { runs } = useChatChainRuns();
    const { catalog, subscribe } = useBoardsCatalog();
    const [open, setOpen] = useState<Record<string, boolean>>({});

    useEffect(subscribe, [subscribe]);
    // The click is given what the row is showing rather than what the record says, because most rows are in neither state yet: a live.
    const toggle = useCallback((id: string, was: boolean) => {
        setOpen(current => ({ ...current, [id]: !was }));
    }, []);

    const ordered = useMemo(() => [...runs].reverse(), [runs]);

    if (!ordered.length) {
        return (
            <div className={styles.panel} data-testid="chain-runs-panel">
                <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="No chain run has been played yet. Press a card’s Play button to start one."
                />
            </div>
        );
    }

    return (
        <div className={`${styles.panel} cms-nav-tree`} role="tree" data-testid="chain-runs-panel">
            {ordered.map(run => {
                const expanded = open[run.id] ?? run.state !== 'ended';
                return (
                    <RunRow
                        key={run.id}
                        run={run}
                        boardSlug={catalog?.boards.find(board => board.id === run.boardId)?.slug}
                        expanded={expanded}
                        onToggle={() => toggle(run.id, expanded)}
                    />
                );
            })}
        </div>
    );
};
