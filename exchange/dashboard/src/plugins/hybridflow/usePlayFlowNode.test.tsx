import { renderHook, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import type { HarnessChainRun } from 'kiao-worker';
import { message } from '@kiao-dashboard-core';
import { readBoardContent } from './boardContent';
import type { ChatChainRunsValue } from './conversations/ChatChainRuns-ctx';


const content = {
    runs: [] as HarnessChainRun[],
    play: vi.fn<ChatChainRunsValue['play']>(),
    isStarting: vi.fn<ChatChainRunsValue['isStarting']>(),
    stop: vi.fn(),
    resume: vi.fn<ChatChainRunsValue['resume']>(),
    restart: vi.fn(),
    forget: vi.fn(),
};
const board = { board: { id: 'board-id' }, handle: null as string | null, content: readBoardContent({}), waitForBoardWrites: vi.fn() };

const showTab = vi.hoisted(() => vi.fn());
vi.mock('@kiao-dashboard-core', async () => ({
    message: (await import('src/core/ui-foundation/feedback/message')).message,
    useDashboardConfig: () => ({ chatEnabled: true }),
    useToolBars: () => ({ showTab }),
}));
vi.mock('./conversations/ChatChainRuns-ctx', () => ({ useChatChainRuns: () => content }));
vi.mock('./Hybridflow-ctx', () => ({ useHybridflow: () => board }));

import { usePlayFlowNode, retryClock } from './usePlayFlowNode';

const HANDLE = 'major';

const running = (over: Partial<HarnessChainRun> = {}): HarnessChainRun => ({
    id: 'run-1',
    name: 'Started 4 Sep 10:00',
    path: HANDLE,
    rootFlowNodeId: 'flow-node-1',
    flowNodeId: 'flow-node-1',
    chat: 'conv-1',
    state: 'playing',
    startedAt: 1_000,
    ...over,
});

beforeEach(() => {
    vi.clearAllMocks();
    content.runs = [];
    content.isStarting.mockReturnValue(false);
    content.play.mockImplementation(async (_request, prepare) => { await prepare?.(); });
    content.resume.mockImplementation(async (_runId, prepare) => { await prepare?.(); });
    board.handle = HANDLE;
    board.content = readBoardContent({});
    board.waitForBoardWrites.mockResolvedValue(true);
});

const play = () => renderHook(() => usePlayFlowNode()).result;

describe('usePlayFlowNode', () => {
    it('names an invalid downstream join without starting a run', () => {
        board.content = readBoardContent({ flowNodes: [
            { id: 'first', title: 'First', onSuccess: { flowNode: 'target' } },
            { id: 'fork', title: 'Fork', type: 'gateway', onSuccess: { flowNodes: ['target'] } },
            { id: 'target', title: 'Target', type: 'shutdown' },
        ] });
        const notice = vi.spyOn(message, 'error').mockReturnValue(undefined as never);
        const result = play();
        act(() => result.current.play('first', 'Invalid'));
        expect(content.play).not.toHaveBeenCalled();
        expect(notice).toHaveBeenCalledWith(expect.stringContaining('“Target” can have only one predecessor'));
        notice.mockRestore();
    });
    it('says nothing is playing when nothing is', () => {
        const result = play();
        expect(result.current.runOn('flow-node-1')).toBeNull();
    });

    it('asks the run to play the flow node, on this board, under the name it was given', async () => {
        const result = play();
        await act(async () => result.current.play('flow-node-1', 'Nightly'));

        expect(content.play).toHaveBeenCalledWith(expect.objectContaining({
            boardId: 'board-id', path: HANDLE, flowNodeId: 'flow-node-1', name: 'Nightly',
        }), expect.any(Function));
        expect(showTab).toHaveBeenCalledWith('conversations');
    });

    it('plays an AI card with the saved Codex profile', async () => {
        board.content = readBoardContent({ flowNodes: [{ id: 'review', type: 'ai', containerProfile: 'coding' }] });
        board.waitForBoardWrites.mockResolvedValueOnce(true);
        const result = play();
        await act(async () => { result.current.play('review', 'Review'); });
        expect(content.play).toHaveBeenCalledWith(expect.objectContaining({ flowNodeId: 'review', containerProfile: 'coding' }), expect.any(Function));
        expect(showTab).toHaveBeenCalledWith('conversations');
    });

    it('waits for script edits to save before starting the run', async () => {
        board.content = readBoardContent({ flowNodes: [{ id: 'script', type: 'system-script', script: 'exit 0', containerProfile: 'report' }] });
        const saved = Promise.withResolvers<boolean>();
        board.waitForBoardWrites.mockReturnValueOnce(saved.promise);
        const result = play();
        act(() => { void result.current.play('script', 'Check'); });
        expect(showTab).not.toHaveBeenCalled();
        await act(async () => { saved.resolve(true); });
        expect(content.play).toHaveBeenCalledWith(expect.objectContaining({ flowNodeId: 'script', containerProfile: 'report' }), expect.any(Function));
        expect(showTab).toHaveBeenCalledWith('hybridflow-ui-terminal');
    });

    it('marks the node the run is on, and reads out what it is doing', () => {
        content.runs = [running()];
        expect(play().current.runOn('flow-node-1')).toMatchObject({ id: 'run-1', state: 'playing' });

        content.runs = [running({ state: 'compacting' })];
        expect(play().current.runOn('flow-node-1')).toMatchObject({ state: 'compacting' });

        content.runs = [running({ state: 'stopping' })];
        expect(play().current.runOn('flow-node-1')).toMatchObject({ state: 'stopping' });

        content.runs = [running({ state: 'waiting', retryAt: 5_000 })];
        expect(play().current.runOn('flow-node-1')).toMatchObject({ state: 'waiting', retryAt: 5_000 });

        content.runs = [running({ state: 'refreshing', retryAt: 9_000 })];
        expect(play().current.runOn('flow-node-1')).toMatchObject({ state: 'refreshing', retryAt: 9_000 });
    });

    it('marks each node its own run is on', () => {
        content.runs = [running(), running({ id: 'run-2', name: 'Second', flowNodeId: 'flow-node-9', state: 'waiting', retryAt: 7_000 })];

        const result = play();
        expect(result.current.runOn('flow-node-1')).toMatchObject({ id: 'run-1', state: 'playing' });
        expect(result.current.runOn('flow-node-9')).toMatchObject({ id: 'run-2', name: 'Second', state: 'waiting' });
        expect(result.current.runOn('flow-node-3')).toBeNull();
    });

    it('marks nothing for a run playing another board', () => {
        content.runs = [running({ path: 'another-board' })];

        expect(play().current.runOn('flow-node-1')).toBeNull();
    });

    it('matches a run to its board after the public address changes', () => {
        board.handle = 'release';
        content.runs = [running({ boardId: 'board-id' }),
            running({ id: 'other', boardId: 'other-board', path: 'release', flowNodeId: 'flow-node-2' })];

        const result = play();
        expect(result.current.runOn('flow-node-1')).toMatchObject({ id: 'run-1' });
        expect(result.current.runOn('flow-node-2')).toBeNull();
    });

    it('shows a suspended or ended run as nothing playing', () => {
        content.runs = [running({ state: 'suspended' })];
        expect(play().current.runOn('flow-node-1')).toBeNull();

        content.runs = [running({ state: 'ended' })];
        expect(play().current.runOn('flow-node-1')).toBeNull();
    });

    it('resumes the suspended run for the node and its linked conversation', async () => {
        content.runs = [
            running({ id: 'other-board', path: 'elsewhere', state: 'suspended' }),
            running({ id: 'different-chat', chat: 'conv-2', state: 'suspended' }),
            running({ state: 'suspended' }),
        ];
        const result = play();
        await act(async () => result.current.resumeOn('flow-node-1', 'conv-1')?.());
        expect(content.resume).toHaveBeenCalledExactlyOnceWith('run-1', expect.any(Function));
        expect(showTab).toHaveBeenCalledWith('conversations');
    });

    it('plays nothing when no board is open', () => {
        board.handle = null;
        const result = play();
        act(() => result.current.play('flow-node-1', 'Nightly'));
        expect(content.play).not.toHaveBeenCalled();
    });

    it('stops the run that holds a node, by its id', () => {
        content.runs = [running()];
        const result = play();
        const on = result.current.runOn('flow-node-1');
        act(() => result.current.stop(on!.id));
        expect(content.stop).toHaveBeenCalledWith('run-1');
    });
});

describe('retryClock', () => {
    it('includes the date for a wait ending today', () => {
        const today = new Date();
        const at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 14, 5).getTime();
        expect(retryClock(at)).toMatch(/\b(14|0?2):05\b/);
        expect(retryClock(at)).not.toMatch(/:\d\d:\d\d/);
        expect(retryClock(at)).toContain(new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(at));
        expect(retryClock(at)).toContain(new Intl.DateTimeFormat(undefined, { month: 'short' }).format(at));
    });

    it('carries the date where the wait is not today', () => {
        const at = new Date(2026, 0, 2, 14, 5).getTime();
        expect(retryClock(at)).toMatch(/\b(14|0?2):05\b/);
        expect(retryClock(at)).toMatch(/2/);
        expect(retryClock(at).length).toBeGreaterThan(6);
    });
});
