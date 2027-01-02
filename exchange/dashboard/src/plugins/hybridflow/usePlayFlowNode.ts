import { useCallback, useMemo } from 'react';
import type { HarnessChainRun } from 'kiao-worker';
import { useDashboardConfig, useToolBars, message } from '@kiao-dashboard-core';
import { formatLocalDateTime } from '@kiao-dashboard-kit/date-time';
import { useChatChainRuns } from './conversations/ChatChainRuns-ctx';
import { CONVERSATIONS_TAB_ID } from './conversations/constants';
import { HYBRIDFLOW_TAB_ID, TERMINAL_TAB_ID } from './constants';
import { useHybridflow } from './Hybridflow-ctx';
import { chainConnectionIssue } from './flowConnections';

export const retryClock = formatLocalDateTime;

export const defaultChainRunName = (at = new Date()): string =>
    `Started ${at.toLocaleDateString([], { day: 'numeric', month: 'short' })} `
    + `${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

export interface FlowNodeRun {
    id: string;
    name: string;

    state: 'playing' | 'compacting' | 'scheduled' | 'polling' | 'queued' | 'waiting' | 'refreshing' | 'stopping';
    /** Upcoming retry or scheduled trigger in epoch milliseconds. */
    retryAt: number | null;
}

export interface FlowNodePlay {
    runOn: (flowNodeId: string) => FlowNodeRun | null;

    isStarting: (flowNodeId: string) => boolean;

    play: (flowNodeId: string, name: string, afterPredecessor?: boolean, predecessorId?: string) => void;

    resumeOn: (flowNodeId: string, chat: string) => (() => void) | undefined;

    stop: (runId: string) => void;
}

/** Suspended and ended runs leave the last turn's mark visible, without a spinner. */
const stateOf = (run: HarnessChainRun): FlowNodeRun['state'] | null => {
    switch (run.state) {
        case 'playing':
        case 'compacting':
        case 'scheduled':
        case 'polling':
        case 'queued':
        case 'waiting':
        case 'refreshing':
        case 'stopping':
            return run.state;
        default:
            return null;
    }
};

/** Worker owns the play lifecycle, independent of this view. */
export const usePlayFlowNode = (): FlowNodePlay => {
    const { board, handle, content, waitForBoardWrites } = useHybridflow();
    const { runs, isStarting: isLaunchPending, play: playRun, resume, stop } = useChatChainRuns();
    const { chatEnabled } = useDashboardConfig();
    const { showTab } = useToolBars();

    const boardId = board?.id;
    const here = useMemo(() => runs.filter(run => (run.boardId ? run.boardId === boardId : run.path === handle)),
        [runs, boardId, handle]);

    const byFlowNode = useMemo(() => {
        const map = new Map<string, FlowNodeRun>();
        here.forEach(run => {
            const state = stateOf(run);
            const current = map.get(run.flowNodeId);
            if (!state || (current && (current.state !== 'queued' || state === 'queued'))) return;
            map.set(run.flowNodeId, {
                id: run.id,
                name: run.name,
                state,
                retryAt: state === 'waiting' || state === 'refreshing' || state === 'scheduled' ? run.retryAt ?? null : null,
            });
        });
        return map;
    }, [here]);

    const runOn = useCallback((flowNodeId: string) => byFlowNode.get(flowNodeId) ?? null, [byFlowNode]);

    const isStarting = useCallback((flowNodeId: string) =>
        !!handle && isLaunchPending({ boardId, path: handle, flowNodeId }), [boardId, handle, isLaunchPending]);

    const prepare = useCallback(async (tab: string) => {
        if (!await waitForBoardWrites()) return false;
        showTab(tab);
        return true;
    }, [showTab, waitForBoardWrites]);

    const resumeOn = useCallback((flowNodeId: string, chat: string) => {
        const suspended = here.find(run => run.state === 'suspended' && run.flowNodeId === flowNodeId && run.chat === chat);
        if (!suspended || !chat) return undefined;
        return () => {
            void resume(suspended.id, () => prepare(suspended.remoteRunId ? HYBRIDFLOW_TAB_ID : CONVERSATIONS_TAB_ID));
        };
    }, [here, prepare, resume]);

    const play = useCallback((flowNodeId: string, name: string, afterPredecessor?: boolean, predecessorId?: string) => {
        if (!chatEnabled || !handle || !content) return;
        if (!afterPredecessor && !predecessorId && runOn(flowNodeId)) return;
        const issue = chainConnectionIssue(content.flowNodes, flowNodeId);
        if (issue) {
            message.error(issue);
            return;
        }
        const node = content.flowNodes.find(node => node.id === flowNodeId);
        const tab = node?.settings.runner ? HYBRIDFLOW_TAB_ID
            : node?.type === 'system-script' ? TERMINAL_TAB_ID : CONVERSATIONS_TAB_ID;
        void playRun({ boardId, path: handle, flowNodeId, name, afterPredecessor, predecessorId,
            containerProfile: node?.containerProfile }, () => prepare(tab));
    }, [boardId, chatEnabled, handle, content, playRun, prepare, runOn]);

    return useMemo(() => ({ runOn, isStarting, play, resumeOn, stop }), [runOn, isStarting, play, resumeOn, stop]);
};
