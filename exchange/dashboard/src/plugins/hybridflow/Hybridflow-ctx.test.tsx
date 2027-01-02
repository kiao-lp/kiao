import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, fireEvent, render } from 'src/test/render';
import { MemoryRouter } from 'react-router-dom';
import { WorkerClientMockProvider, WorkerError, type WorkerClient } from 'kiao-worker';
import { ConfirmationProvider } from 'src/core/ui-foundation/forms/ConfirmationDialog';

/** Board reads and writes use an in-memory Hybridflow client in these tests. */

/** The one agent this deployment offers, with the three modes Claude publishes: what a node made on. */
const AGENTS = await vi.hoisted(async () => {
    const { harnessOptions } = await import('src/test/harnesses');
    return [harnessOptions({
        models: [{ value: 'opus', label: 'Opus' }, { value: 'haiku', label: 'Haiku' }],
        efforts: [{ value: 'high', label: 'High' }],
    })];
});

vi.mock('./useHarnessOptions', () => ({
    useHarnessOptions: () => ({ harnesses: AGENTS, optionsFor: () => AGENTS[0] }),
}));

/** The store's only agent, used when creating an AI task on the board. */
vi.mock('./Agents-ctx', () => ({
    useAgents: () => ({
        agents: [{ id: 'agent-1', name: 'Reviewer', harnesses: ['claude'], published: { harnesses: ['claude'] } }],
        loading: false,
        error: null,
    }),
}));

import { BoardEvents } from './interactive/boardEvents';
import { HybridflowProvider, useHybridflow } from './Hybridflow-ctx';
import { FlowNodeEditingProvider, useFlowNodeEditing } from './FlowNodeEditing-ctx';
import { FakeHybridflowClient, HybridflowClientProvider, HybridflowError, type BoardDetailDto, type ChangesDto, type FlowNodeDto } from './service';
import { newFlowNode, readBoardContent, BoardContent } from './boardContent';

const HANDLE = 'major';

type FlowNodeSpec = { id: string; title: string } & Record<string, unknown>;

/** A board of the nodes it should show — the shape the service publishes, read by the board's own. */
const boardOf = (...flowNodes: FlowNodeSpec[]): BoardContent => readBoardContent({ flowNodes });

/** One node, as the wire holds it. */
const node = (id: string, title = id, over: Record<string, unknown> = {}): FlowNodeSpec =>
    ({ id, title, ...over });

let service: FakeHybridflowClient;
const readFile = vi.fn<WorkerClient['getFileText']>();

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter>
        <HybridflowClientProvider client={service.asClient()}>
            <WorkerClientMockProvider mock={{ workerClient: { getFileText: readFile } as unknown as WorkerClient }}>
                <ConfirmationProvider>
                    <HybridflowProvider>{children}</HybridflowProvider>
                </ConfirmationProvider>
            </WorkerClientMockProvider>
        </HybridflowClientProvider>
    </MemoryRouter>
);

const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (cause: unknown) => void;
    const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject };
};

const openedBoard = async () => {
    const { result } = renderHook(() => useHybridflow(), { wrapper });
    act(() => { result.current.openBoard(HANDLE); });
    await tick();
    return result;
};

type BoardResult = { current: ReturnType<typeof useHybridflow> };

/** What the board is showing — what every assertion here is about. */
const shape = (result: BoardResult) =>
    (result.current.content?.flowNodes ?? []).map(flowNode => flowNode.title);

const flowNodeById = (result: BoardResult, id: string) =>
    (result.current.content?.flowNodes ?? []).find(t => t.id === id);

/** Every call the board has sent, in order. */
const sent = () => service.calls.filter(call => !call.startsWith('board '));

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    readFile.mockReset().mockRejectedValue(new WorkerError('File not found', 404, 'Not Found'));
    service = new FakeHybridflowClient(boardOf(node('t1', 'Write the plan')), HANDLE);
});

afterEach(() => { vi.useRealTimers(); });

describe('Hybridflow – opening and closing', () => {
    it('reads the board again when it is reopened', async () => {
        const result = await openedBoard();
        expect(shape(result)).toEqual(['Write the plan']);

        act(() => { result.current.closeBoard(); });
        service.content = boardOf(node('t1', 'Write the plan'), node('t2', 'Added by hand'));
        act(() => { result.current.openBoard(HANDLE); });
        await tick();

        expect(shape(result)).toEqual(['Write the plan', 'Added by hand']);
    });

    it('discards an opening response after closing and reopening the same handle', async () => {
        const stale = await service.board(HANDLE);
        const opening = deferred<BoardDetailDto>();
        const read = vi.spyOn(service.asClient(), 'board').mockReturnValueOnce(opening.promise);
        const changes = vi.spyOn(service, 'changes');
        const { result } = renderHook(() => useHybridflow(), { wrapper });

        act(() => { result.current.openBoard(HANDLE); });
        expect(result.current).toMatchObject({ loading: true, board: null, content: null, error: null });
        expect(changes).not.toHaveBeenCalled();

        act(() => { result.current.closeBoard(); });
        expect(read.mock.calls[0][1]?.aborted).toBe(true);
        expect(result.current).toMatchObject({ loading: false, board: null, content: null, error: null });
        service.cursor = 8;
        service.content = boardOf(node('t1', 'Reopened'));
        act(() => { result.current.openBoard(HANDLE); });
        await tick();

        await act(async () => { opening.resolve({ ...stale, cursor: 99 }); });
        expect(shape(result)).toEqual(['Reopened']);
        expect(result.current).toMatchObject({ loading: false, error: null });
        expect(read.mock.calls.map(([handle]) => handle)).toEqual([HANDLE, HANDLE]);
        expect(changes).toHaveBeenCalledExactlyOnceWith(service.summary.id, 8,
            { wait: true, signal: expect.any(AbortSignal) });
        expect(read.mock.invocationCallOrder[1]).toBeLessThan(changes.mock.invocationCallOrder[0]);
    });

    it('leaves an open board alone when it is pointed at the same handle', async () => {
        const result = await openedBoard();

        act(() => { result.current.openBoard(HANDLE); });
        act(() => { result.current.openBoard(HANDLE); });
        await tick();

        expect(service.calls.filter(call => call.startsWith('board '))).toHaveLength(1);
    });

    it('says so when the handle names no board', async () => {
        service.board = async () => { throw Object.assign(new Error('gone'), { status: 404, gone: true }); };
        const { result } = renderHook(() => useHybridflow(), { wrapper });
        act(() => { result.current.openBoard('nowhere'); });
        await tick();

        expect(result.current.content).toBeNull();
        expect(result.current.error).toBeTruthy();
    });
});

describe('Hybridflow – following the board it is open on', () => {
    it('shows a change made while the board sits on it', async () => {
        const result = await openedBoard();

        service.elsewhere(() => boardOf(
            node('t1', 'Write the plan', { status: 'done', body: 'Answered' }),
        ));
        await tick();

        expect(flowNodeById(result, 't1')).toMatchObject({ status: 'done', body: 'Answered' });
    });

    it('shows a node a turn added', async () => {
        const result = await openedBoard();

        service.elsewhere(() => boardOf(
            node('t1', 'Write the plan'), node('t9', 'Added by a turn'),
        ));
        await tick();

        expect(shape(result)).toEqual(['Write the plan', 'Added by a turn']);
    });

    it('reads the board when it is asked to', async () => {
        const result = await openedBoard();

        service.content = boardOf(node('t1', 'Write the plan', { status: 'running' }));
        act(() => { result.current.reloadBoard(); });
        await tick();

        expect(flowNodeById(result, 't1')!.status).toBe('running');
    });

    it('accepts a refresh from the board slug and keeps the newest conversation selection', async () => {
        const { result } = renderHook(() => useHybridflow(), { wrapper });
        act(() => { result.current.openBoard(service.summary.id); });
        await tick();
        const previous = await service.board(HANDLE);
        const delayed = deferred<BoardDetailDto>();
        vi.spyOn(service.asClient(), 'board').mockReturnValueOnce(delayed.promise);
        act(() => { void result.current.reloadBoard(HANDLE); });
        service.content = boardOf(node('t1', 'Write the plan', { type: 'ai', secondaryChats: ['chat'] }));
        service.cursor++;
        await act(async () => { await result.current.reloadBoard(HANDLE); });
        await act(async () => { delayed.resolve(previous); });
        expect(flowNodeById(result, 't1')).toMatchObject({ chat: '', secondaryChats: ['chat'] });
    });

    it('keeps the editor and queued writes attached to the board across a rename', async () => {
        const result = await openedBoard();
        act(() => result.current.select('t1'));
        const openingId = result.current.openingId;
        const stale = await service.board(HANDLE);
        const delayed = deferred<BoardDetailDto>();
        const read = vi.spyOn(service, 'board').mockReturnValueOnce(delayed.promise);
        act(() => { void result.current.reloadBoard(); });

        const renamed = await service.patchBoard(service.summary.id, { name: 'Release', slug: 'release' });
        act(() => {
            result.current.updateBoardSummary(renamed);
            void result.current.editFlowNode('t1', { title: 'Local title' });
        });
        act(() => result.current.openBoard('release'));
        await act(async () => { delayed.resolve(stale); });

        expect(result.current).toMatchObject({ board: renamed, handle: 'release', openingId, selected: 't1' });
        expect(shape(result)).toEqual(['Local title']);
        expect(read).toHaveBeenCalledExactlyOnceWith(renamed.id, undefined);
        expect(sent()).toContain(`patchFlowNode ${renamed.id} t1 title`);
    });

    it('discards a late watch read and a late reload error after switching boards', async () => {
        const stale = await service.board(HANDLE);
        const changes = vi.spyOn(service, 'changes');
        const result = await openedBoard();
        const watched = deferred<BoardDetailDto>();
        const reloaded = deferred<BoardDetailDto>();
        const read = vi.spyOn(service.asClient(), 'board')
            .mockReturnValueOnce(watched.promise)
            .mockReturnValueOnce(reloaded.promise);

        service.elsewhere(() => boardOf(node('t1', 'Old board changed')));
        await tick();
        act(() => { result.current.reloadBoard(); });
        expect(read.mock.calls[0][1]).toBeDefined();
        expect(read.mock.calls[1][1]).toBeUndefined();

        const newWatch = deferred<ChangesDto>();
        changes.mockReturnValueOnce(newWatch.promise);
        service.summary = { ...service.summary, id: 'another-id', slug: 'another' };
        service.cursor = 20;
        service.content = boardOf(node('t1', 'New board'));
        act(() => { result.current.openBoard('another'); });
        await tick();
        expect(read.mock.calls[0][1]?.aborted).toBe(true);

        await act(async () => {
            watched.resolve({ ...stale, cursor: 99 });
            reloaded.reject(new HybridflowError(404, 'Old board gone'));
        });
        expect(result.current).toMatchObject({ board: service.summary, error: null, loading: false });
        expect(shape(result)).toEqual(['New board']);

        await act(async () => { newWatch.reject(new Error('Watch interrupted')); });
        await tick(3000);
        const patch = vi.spyOn(service, 'patchFlowNode');
        act(() => { void result.current.editFlowNode('t1', { body: 'Local body' }); });
        service.elsewhere(() => boardOf(node('t1', 'Server title', { status: 'done' })));
        await tick();
        expect(flowNodeById(result, 't1')).toMatchObject({ title: 'Server title', body: 'Local body', status: 'done' });
        expect(patch).toHaveBeenCalledExactlyOnceWith('another-id', 't1', { body: 'Local body' });
        expect(read.mock.calls.map(([handle]) => handle)).toEqual([stale.board.id, stale.board.id, 'another', 'another-id']);
        expect(changes.mock.calls.map(([id, since]) => [id, since])).toEqual([
            [stale.board.id, 1], ['another-id', 20], ['another-id', 20], ['another-id', 21],
        ]);
    });

    it('keeps the view after a read error and clears the content when a board is gone', async () => {
        const result = await openedBoard();
        const read = vi.spyOn(service.asClient(), 'board')
            .mockRejectedValueOnce(new Error('Read unavailable'))
            .mockRejectedValueOnce(new HybridflowError(404, 'Gone'));

        act(() => { result.current.reloadBoard(); });
        await tick();
        expect(shape(result)).toEqual(['Write the plan']);
        expect(result.current).toMatchObject({ board: service.summary, loading: false, error: 'Read unavailable' });

        act(() => { result.current.reloadBoard(); });
        await tick();
        expect(result.current).toMatchObject({
            board: service.summary, content: null, loading: false, error: 'There is no board at this address.',
        });

        service.elsewhere(() => boardOf(node('t1', 'Available again')));
        await tick();
        expect(shape(result)).toEqual(['Available again']);
        expect(result.current.error).toBeNull();
        expect(read.mock.calls.map(([handle, signal]) => [handle, !!signal])).toEqual([
            [service.summary.id, false], [service.summary.id, false], [service.summary.id, true],
        ]);
    });

    it('retries a failed watch from the same cursor after the delay', async () => {
        const changes = vi.spyOn(service, 'changes').mockRejectedValueOnce(new Error('Watch unavailable'));
        const result = await openedBoard();
        await tick(2999);
        expect(changes).toHaveBeenCalledTimes(1);
        expect(result.current.error).toBeNull();

        await tick(1);
        expect(changes.mock.calls.map(([id, since]) => [id, since])).toEqual([
            [service.summary.id, 1], [service.summary.id, 1],
        ]);
        service.elsewhere(() => boardOf(node('t1', 'Watch recovered')));
        await tick();
        expect(shape(result)).toEqual(['Watch recovered']);
    });

    it('keeps the watch cursor when the changed board could not be read', async () => {
        const result = await openedBoard();
        vi.spyOn(service, 'board').mockRejectedValueOnce(new Error('Connection lost'));
        service.elsewhere(() => boardOf(node('t1', 'New title')));
        await tick();
        expect(result.current.error).toBe('Connection lost');

        await tick(3000);
        expect(shape(result)).toEqual(['New title']);
        expect(result.current.error).toBeNull();
    });

    it('keeps the open flow node through a change arriving from the service', async () => {
        const result = await openedBoard();
        act(() => { result.current.select('t1'); });
        const opened = result.current.openingId;

        service.elsewhere(() => boardOf(node('t1', 'Write the plan', { status: 'done' })));
        await tick();

        expect(result.current.selected).toBe('t1');
        expect(result.current.openingId).toBe(opened);
        expect(result.current.selectedFlowNode!.flowNode.status).toBe('done');
    });
});

describe('Hybridflow – written at both ends at once', () => {
    it('keeps the caret when a board refresh renders between two deferred description edits', async () => {
        const initial = 'Review checklist.';
        service.content = boardOf(node('t1', 'Review', { body: initial }));
        const patch = vi.spyOn(service, 'patchFlowNode');
        let board!: ReturnType<typeof useHybridflow>;
        const Editor = () => {
            board = useHybridflow();
            const { body, editBody } = useFlowNodeEditing();
            return <textarea value={body} onChange={event => editBody(event.target.value)} />;
        };
        const { getByRole } = render(<FlowNodeEditingProvider><Editor /></FlowNodeEditingProvider>, { wrapper });
        act(() => { board.openBoard(HANDLE); });
        await tick();
        act(() => { board.select('t1'); });
        const input = getByRole('textbox') as HTMLTextAreaElement;
        input.focus();
        const type = (text: string) => {
            const { value, selectionStart, selectionEnd } = input;
            const caret = selectionStart + text.length;
            fireEvent.change(input, { target: {
                value: value.slice(0, selectionStart) + text + value.slice(selectionEnd),
                selectionStart: caret, selectionEnd: caret,
            } });
        };
        const insertion = initial.indexOf('checklist');
        input.setSelectionRange(insertion, insertion);
        // The watch delivers a title change with the original body while the canvas is still rendering.
        await act(async () => {
            type('n');
            service.elsewhere(() => boardOf(node('t1', 'New title', { body: initial })));
            await vi.advanceTimersByTimeAsync(0);
            type('e');
        });
        expect(board.selectedFlowNode?.flowNode.title).toBe('New title');
        expect(input).toHaveValue('Review nechecklist.');
        expect(input.selectionStart).toBe(insertion + 2);
        expect(input.selectionEnd).toBe(insertion + 2);
        type('w ');
        expect(input).toHaveValue('Review new checklist.');
        await tick(1000);
        expect(patch).toHaveBeenCalledExactlyOnceWith(service.summary.id, 't1', { body: 'Review new checklist.' });
    });

    it.each(['watch first', 'patch first'])('accepts a newer remote description with the %s', async order => {
        const result = await openedBoard();
        const { flowNodes: [node], ...board } = await service.board(HANDLE);
        const patch = deferred<FlowNodeDto>();
        vi.spyOn(service, 'patchFlowNode').mockReturnValueOnce(patch.promise);
        act(() => { void result.current.editFlowNode('t1', { body: 'Local edit' }); });
        const acknowledge = () => act(async () => { patch.resolve({ ...node, body: 'Local edit', revision: 2 }); });
        if (order === 'patch first') await acknowledge();

        vi.spyOn(service, 'board').mockResolvedValueOnce({
            ...board, cursor: board.cursor + 1,
            flowNodes: [{ ...node, title: 'Remote title', body: 'Remote edit', revision: 3 }],
        });
        service.elsewhere(content => content);
        await tick();
        expect(flowNodeById(result, 't1')?.title).toBe('Remote title');
        if (order === 'watch first') {
            expect(flowNodeById(result, 't1')?.body).toBe('Local edit');
            await acknowledge();
        }
        expect(flowNodeById(result, 't1')?.body).toBe('Remote edit');
    });

    it('settles each field of a patch independently while a later edit returns one field to its original value', async () => {
        const result = await openedBoard();
        const { flowNodes: [node], ...board } = await service.board(HANDLE);
        const original = node.title;
        const first = deferred<FlowNodeDto>();
        const second = deferred<FlowNodeDto>();
        vi.spyOn(service, 'patchFlowNode').mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        act(() => {
            void result.current.editFlowNode('t1', { title: 'First title', body: 'First body' });
            void result.current.editFlowNode('t1', { title: original });
        });
        const saved = { ...node, title: 'First title', body: 'First body', revision: 2 };
        await act(async () => first.resolve(saved));
        vi.spyOn(service, 'board').mockResolvedValueOnce({
            ...board, flowNodes: [{ ...saved, body: 'External body', revision: 3 }],
        });
        await act(async () => result.current.reloadBoard());
        expect(flowNodeById(result, 't1')).toMatchObject({ title: original, body: 'External body' });
        await act(async () => second.resolve({ ...saved, title: original, revision: 4 }));
        expect(flowNodeById(result, 't1')?.title).toBe(original);
    });

    it('keeps blank criteria through a normalized save and accepts a later external edit', async () => {
        const result = await openedBoard();
        const { flowNodes: [node], ...board } = await service.board(HANDLE);
        const criteria = [{ id: 'c', text: 'Verify ' }, { id: 'new', text: '' }];
        const saved = { ...node, criteria: [{ id: 'c', text: 'Verify' }], revision: 2 };
        vi.spyOn(service, 'patchFlowNode').mockResolvedValueOnce(saved);
        await act(async () => { await result.current.editFlowNode('t1', { criteria }); });
        const read = vi.spyOn(service, 'board').mockResolvedValueOnce({ ...board, flowNodes: [saved] });
        await act(async () => result.current.reloadBoard());
        expect(flowNodeById(result, 't1')?.criteria).toEqual(criteria);
        const remote = [{ id: 'c', text: 'Checked elsewhere' }];
        read.mockResolvedValueOnce({ ...board, flowNodes: [{ ...saved, criteria: remote, revision: 3 }] });
        await act(async () => result.current.reloadBoard());
        expect(flowNodeById(result, 't1')?.criteria).toEqual(remote);
    });

    it('keeps a workflow rename through a stale snapshot and its trimmed echo', async () => {
        service.content.workflows = [{ id: 'w1', name: 'Review plan' }];
        const result = await openedBoard();
        const { workflows: [workflow], ...board } = await service.board(HANDLE);
        const saved = { ...workflow, name: 'Review plan', revision: 3 };
        const patch = deferred<typeof saved>();
        vi.spyOn(service, 'patchWorkflow').mockReturnValueOnce(patch.promise);
        act(() => { result.current.editWorkflow(workflow.id, 'Review plan '); });
        const read = vi.spyOn(service, 'board');
        for (const name of ['Earlier name', 'Review plan']) {
            read.mockResolvedValueOnce({ ...board, workflows: [{ ...saved, name, revision: name === saved.name ? 3 : 2 }] });
            await act(async () => result.current.reloadBoard());
            expect(result.current.content?.workflows[0].name).toBe('Review plan ');
        }
        await act(async () => patch.resolve(saved));
        expect(result.current.content?.workflows[0].name).toBe('Review plan ');
        read.mockResolvedValueOnce({ ...board, workflows: [{ ...saved, name: 'Remote name', revision: 4 }] });
        await act(async () => result.current.reloadBoard());
        expect(result.current.content?.workflows[0].name).toBe('Remote name');
    });

    it('recovers the saved description when the write erasing it fails', async () => {
        const result = await openedBoard();
        const board = await service.board(HANDLE);
        const saved = { ...board.flowNodes[0], body: 'Saved description', revision: 2 };
        vi.spyOn(service, 'patchFlowNode')
            .mockResolvedValueOnce(saved)
            .mockRejectedValueOnce(new Error('Write unavailable'));
        await act(async () => { await result.current.editFlowNode('t1', { body: saved.body }); });
        vi.spyOn(service, 'board').mockResolvedValueOnce({ ...board, flowNodes: [saved] });
        await act(async () => { expect(await result.current.editFlowNode('t1', { body: '' })).toBe(false); });
        expect(flowNodeById(result, 't1')?.body).toBe(saved.body);
    });

    // The point of the whole thing: starting a play must not stop the next ticket being written, and writing it.
    it('keeps a ticket typed here and a mark made by the run', async () => {
        service = new FakeHybridflowClient(
            boardOf(node('t1', 'Played'), node('t2', 'Next one')), HANDLE);
        const result = await openedBoard();

        act(() => { result.current.editFlowNode('t2', { title: 'Next one, written up' }); });
        service.elsewhere(() => boardOf(
            node('t1', 'Played', { status: 'done', chat: 'chat-1' }),
            node('t2', 'Next one'),
        ));
        await tick();

        expect(flowNodeById(result, 't1')).toMatchObject({ status: 'done', chat: 'chat-1' });
        expect(flowNodeById(result, 't2')!.title).toBe('Next one, written up');
        // And the write that was sent names the field that was typed and no other: the run's mark was never.
        expect(sent()).toEqual([`patchFlowNode ${service.summary.id} t2 title`]);
    });

    it('takes a mark made on the very flow node being read', async () => {
        service = new FakeHybridflowClient(
            boardOf(node('t1', 'Played', { body: 'Do the thing.' })), HANDLE);
        const result = await openedBoard();

        act(() => { result.current.editFlowNode('t1', { title: 'Played, retitled' }); });
        service.elsewhere(() => boardOf(
            node('t1', 'Played', { body: 'Do the thing.', status: 'done', chat: 'chat-1' }),
        ));
        await tick();

        expect(flowNodeById(result, 't1')!.title).toBe('Played, retitled');
        expect(flowNodeById(result, 't1')!.body).toBe('Do the thing.');
        expect(flowNodeById(result, 't1')!.status).toBe('done');
        expect(flowNodeById(result, 't1')!.chat).toBe('chat-1');
    });

    it('keeps a node placed here while the run was writing the board', async () => {
        service = new FakeHybridflowClient(boardOf(
            node('t1', 'Played', { spot: { x: 0, y: 0 } }),
        ), HANDLE);
        const result = await openedBoard();

        act(() => { result.current.moveSpots(['t1'], 100, 50); });
        service.elsewhere(() => boardOf(node('t1', 'Played', { status: 'done' })));
        await tick();

        expect(flowNodeById(result, 't1')!.spot).toEqual({ x: 100, y: 50 });
        expect(flowNodeById(result, 't1')!.status).toBe('done');
        expect(sent()).toEqual([`patchFlowNode ${service.summary.id} t1 spot`]);
    });
});

describe('Hybridflow – what a gesture sends', () => {
    it('holds successive description edits and sends only the final value after a pause', async () => {
        const result = await openedBoard();
        const patch = vi.spyOn(service, 'patchFlowNode');
        act(() => { void result.current.editFlowNodeBody('t1', 'First draft'); });
        await tick(900);
        act(() => { void result.current.editFlowNodeBody('t1', 'Final draft'); });
        await tick(900);
        expect(patch).not.toHaveBeenCalled();
        expect(flowNodeById(result, 't1')?.body).toBe('Final draft');

        await tick(100);
        expect(patch).toHaveBeenCalledExactlyOnceWith(service.summary.id, 't1', { body: 'Final draft' });
    });

    it('keeps descriptions on their original tasks and flushes them before playback', async () => {
        service.content = boardOf(node('t1'), node('t2'));
        const result = await openedBoard();
        const patch = vi.spyOn(service, 'patchFlowNode');
        await act(async () => {
            void result.current.editFlowNodeBody('t1', 'First task description');
            void result.current.editFlowNodeBody('t2', 'Second task description');
            expect(await result.current.waitForBoardWrites()).toBe(true);
        });
        expect(patch.mock.calls.map(([, id, fields]) => [id, fields])).toEqual([
            ['t1', { body: 'First task description' }], ['t2', { body: 'Second task description' }],
        ]);
    });

    it('resolves edits only after their queued service writes finish', async () => {
        const result = await openedBoard();
        let finish!: () => void;
        const patch = vi.spyOn(service, 'patchFlowNode').mockImplementationOnce(() => new Promise(resolve => {
            finish = () => resolve(undefined);
        }));
        let first!: Promise<boolean>;
        let second!: Promise<boolean>;
        act(() => {
            first = result.current.editFlowNode('t1', { status: 'running' });
            second = result.current.editFlowNode('t1', { status: 'done', output: 'Approved' });
        });
        const saved = vi.fn();
        void second.then(saved);
        await tick();
        expect(patch).toHaveBeenCalledTimes(1);
        expect(saved).not.toHaveBeenCalled();

        await act(async () => {
            finish();
            expect(await first).toBe(true);
            expect(await second).toBe(true);
        });
        expect(patch).toHaveBeenNthCalledWith(2, service.summary.id, 't1', { status: 'done', output: 'Approved' });
        expect(saved).toHaveBeenCalledWith(true);
    });

    it('reports a failed edit and keeps the queue usable for a retry', async () => {
        const result = await openedBoard();
        vi.spyOn(service, 'patchFlowNode').mockRejectedValueOnce(new Error('Unavailable'));
        let saved!: boolean;
        await act(async () => { saved = await result.current.editFlowNode('t1', { status: 'done', output: 'Approved' }); });
        expect(saved).toBe(false);

        await act(async () => { saved = await result.current.editFlowNode('t1', { status: 'done', output: 'Approved' }); });
        expect(saved).toBe(true);
    });

    it('waits for the recovery read before sending the next queued patch', async () => {
        const result = await openedBoard();
        service.content = boardOf(node('t1', 'Write the plan', { status: 'done' }));
        const server = await service.board(HANDLE);
        const recovery = deferred<BoardDetailDto>();
        const read = vi.spyOn(service.asClient(), 'board').mockReturnValueOnce(recovery.promise);
        const patch = vi.spyOn(service, 'patchFlowNode').mockRejectedValueOnce(new Error('Write unavailable'));
        let first!: Promise<boolean>;
        let second!: Promise<boolean>;

        act(() => {
            first = result.current.editFlowNode('t1', { title: 'Local title' });
            second = result.current.editFlowNode('t1', { body: 'Local body' });
        });
        await tick();
        expect(patch).toHaveBeenCalledExactlyOnceWith(service.summary.id, 't1', { title: 'Local title' });
        expect(read).toHaveBeenCalledExactlyOnceWith(service.summary.id, undefined);
        expect(result.current.error).toBe('Write unavailable');

        await act(async () => {
            recovery.resolve(server);
            expect(await first).toBe(false);
            expect(await second).toBe(true);
        });
        expect(patch.mock.calls).toEqual([
            [service.summary.id, 't1', { title: 'Local title' }], [service.summary.id, 't1', { body: 'Local body' }],
        ]);
        expect(patch.mock.invocationCallOrder[0]).toBeLessThan(read.mock.invocationCallOrder[0]);
        expect(read.mock.invocationCallOrder[0]).toBeLessThan(patch.mock.invocationCallOrder[1]);
        expect(flowNodeById(result, 't1')).toMatchObject({ title: 'Local title', body: 'Local body', status: 'done' });
        expect(result.current.error).toBeNull();
    });

    it('drains writes in order across a board switch and skips recovery for the old board', async () => {
        const originalId = service.summary.id;
        const read = vi.spyOn(service.asClient(), 'board');
        const result = await openedBoard();
        const pending = deferred<undefined>();
        const patch = vi.spyOn(service, 'patchFlowNode').mockReturnValueOnce(pending.promise);
        const edit = (title: string) => result.current.editFlowNode('t1', { title });
        const save = vi.fn();

        act(() => {
            void edit('Old first').then(save);
            void edit('Old second').then(save);
        });
        await tick();
        service.summary = { ...service.summary, id: 'another-id', slug: 'another' };
        act(() => { result.current.openBoard('another'); });
        await tick();
        act(() => { void edit('New first').then(save); });
        expect(patch).toHaveBeenCalledExactlyOnceWith(originalId, 't1', { title: 'Old first' });

        await act(async () => { pending.reject(new Error('Old write failed')); });
        expect(patch.mock.calls).toEqual([
            [originalId, 't1', { title: 'Old first' }],
            [originalId, 't1', { title: 'Old second' }],
            ['another-id', 't1', { title: 'New first' }],
        ]);
        expect(save.mock.calls).toEqual([[false], [true], [true]]);
        expect(read.mock.calls.map(([handle]) => handle)).toEqual([HANDLE, 'another']);
        expect(shape(result)).toEqual(['New first']);
        expect(result.current.error).toBeNull();
    });

    it('sends one call per gesture, naming only what it changed', async () => {
        service = new FakeHybridflowClient(
            boardOf(node('t1', 'One'), node('t2', 'Two')), HANDLE);
        const result = await openedBoard();

        act(() => { result.current.editFlowNode('t1', { title: 'Renamed' }); });
        act(() => { result.current.setFlowNodeStatus('t1', 'done'); });
        act(() => { result.current.chainFlowNode('t1', 't2'); });
        act(() => { result.current.removeFlowNode('t1'); });
        await tick();

        expect(sent()).toEqual([
            `patchFlowNode ${service.summary.id} t1 title`,
            `patchFlowNode ${service.summary.id} t1 status`,
            `chainFlowNode ${service.summary.id} t1 -> t2`,
            `deleteFlowNodes ${service.summary.id} t1`,
        ]);
    });

    it('creates a node under the id it minted for it', async () => {
        const result = await openedBoard();

        await act(async () => { await result.current.addFlowNode('ai', { x: 0, y: 0 }); });
        const made = result.current.selectedFlowNode!.flowNode.id;
        expect(result.current.selectedFlowNode?.flowNode.body).toBe('');
        await tick();

        expect(sent()).toEqual([`createFlowNodes ${service.summary.id} ${made}`]);
    });

    it('sends nothing for a gesture that found nothing to do', async () => {
        const result = await openedBoard();

        act(() => { result.current.cloneFlowNode('gone'); });
        await tick();

        expect(sent()).toEqual([]);
    });

    it('files a workflow round the nodes it names, and opens it', async () => {
        service = new FakeHybridflowClient(
            boardOf(node('t1', 'One'), node('t2', 'Two')), HANDLE);
        const result = await openedBoard();

        act(() => { result.current.createWorkflow(['t1', 't2']); });
        const filed = result.current.selectedWorkflow;
        await tick();

        expect(filed).toBeTruthy();
        expect(sent()).toEqual([`createWorkflow ${service.summary.id} ${filed}`]);
        expect(result.current.content?.workflows).toEqual([{ id: filed, name: '' }]);
        expect(result.current.content?.flowNodes.map(flowNode => flowNode.workflow))
            .toEqual([filed, filed]);
    });

    it('ungroups the nodes of a workflow taken off, and one a delete emptied', async () => {
        service = new FakeHybridflowClient(
            boardOf(node('t1', 'One'), node('t2', 'Two')), HANDLE);
        const result = await openedBoard();
        act(() => { result.current.createWorkflow(['t1', 't2']); });
        const filed = result.current.selectedWorkflow!;
        await tick();

        act(() => { result.current.removeFlowNodes(['t1', 't2']); });
        await tick();

        expect(result.current.content?.workflows).toEqual([]);
        expect(sent()).toContain(`deleteWorkflows ${service.summary.id} ${filed}`);
    });
});

describe('Hybridflow – a board written with columns', () => {
    it('reads the nodes and leaves the columns behind', async () => {
        service = new FakeHybridflowClient(readBoardContent({
            columns: [{ id: 'col-Todo', title: 'Todo' }],
            flowNodes: [node('t1', 'Write the plan')],
        }), HANDLE);
        const result = await openedBoard();

        expect(shape(result)).toEqual(['Write the plan']);
    });
});

describe('Hybridflow – the open flow node', () => {
    it.each(['ai', 'human'] as const)('starts a new %s task with the saved Markdown footer', async type => {
        const result = await openedBoard();
        const create = vi.spyOn(service, 'createFlowNodes');
        const footer = '## Review\n\n- Check the diff  \n- Run the tests';
        readFile.mockResolvedValueOnce(footer);

        await act(async () => { await result.current.addFlowNode(type, { x: 0, y: 0 }); });
        await tick();

        const body = `\n\n${footer}`;
        expect(result.current.selectedFlowNode?.flowNode).toMatchObject({ type, body });
        expect(create).toHaveBeenCalledExactlyOnceWith(service.summary.id, [expect.objectContaining({ type, body })]);
    });

    it('discards pending creation when the same board closes and reopens', async () => {
        const result = await openedBoard();
        const footer = deferred<string>();
        readFile.mockReturnValueOnce(footer.promise);
        let creating: Promise<boolean>;
        act(() => { creating = result.current.addFlowNode('ai', { x: 0, y: 0 }); });
        act(() => { result.current.closeBoard(); });
        act(() => { result.current.openBoard(HANDLE); });
        await tick();

        await act(async () => {
            footer.resolve('## Review');
            expect(await creating).toBe(false);
        });
        expect(shape(result)).toEqual(['Write the plan']);
        expect(sent()).toEqual([]);
    });

    it('opens the flow node it creates', async () => {
        const result = await openedBoard();

        act(() => { result.current.select('t1'); });
        expect(result.current.selectedFlowNode!.flowNode.title).toBe('Write the plan');
        const opened = result.current.openingId;

        await act(async () => { await result.current.addFlowNode('ai', { x: 320, y: 160 }); });

        expect(result.current.selectedFlowNode!.flowNode.spot).toEqual({ x: 320, y: 160 });
        expect(result.current.openingId).toBeGreaterThan(opened);
        expect(shape(result)).toEqual(['Write the plan', '']);
    });

    it('makes a node of the kind picked, at the point on the canvas it was asked for', async () => {
        const result = await openedBoard();

        act(() => { result.current.addFlowNode('scheduler', { x: 320, y: 160 }); });

        const made = result.current.selectedFlowNode!;
        expect(made.flowNode.type).toBe('scheduler');
        expect(made.flowNode.title).toBe('');
        expect(made.flowNode.spot).toEqual({ x: 320, y: 160 });
        expect(shape(result)).toEqual(['Write the plan', '']);
        expect(readFile).not.toHaveBeenCalled();
    });

    it('fills in a new task from the latest board defaults and keeps its copy', async () => {
        const result = await openedBoard();
        const aiDefaults = { agent: 'agent-1', harness: 'claude', model: 'haiku', effort: 'high', permission: 'manual' };
        await act(async () => { await result.current.editBoardSettings({ aiDefaults }); });
        await act(async () => { await result.current.addFlowNode('ai', { x: 0, y: 0 }); });
        expect(result.current.selectedFlowNode!.flowNode.settings).toEqual(aiDefaults);
        await act(async () => { await result.current.editBoardSettings({ aiDefaults: {} }); });
        expect(result.current.selectedFlowNode!.flowNode.settings).toEqual(aiDefaults);
    });

    it('assigns the agent selected during AI task creation', async () => {
        const result = await openedBoard();

        await act(async () => { await result.current.addFlowNode('ai', { x: 0, y: 0 }, '', 'selected-agent'); });
        expect(result.current.selectedFlowNode!.flowNode.settings)
            .toEqual({ agent: 'selected-agent' });

        act(() => { result.current.addFlowNode('shutdown', { x: 0, y: 0 }); });
        expect(result.current.selectedFlowNode!.flowNode.type).toBe('shutdown');
        expect(result.current.selectedFlowNode!.flowNode.settings).toEqual({});
    });

    it('opens the copy a clone makes, not the node it was made from', async () => {
        const result = await openedBoard();

        act(() => { result.current.cloneFlowNode('t1'); });

        expect(shape(result)).toEqual(['Write the plan', 'Write the plan']);
        expect(result.current.selected).not.toBe('t1');
        expect(result.current.selectedFlowNode!.flowNode.id).toBe(result.current.content!.flowNodes[1].id);
    });

    it('leaves the board alone when the node a clone names has gone', async () => {
        const result = await openedBoard();

        act(() => { result.current.cloneFlowNode('nowhere'); });

        expect(shape(result)).toEqual(['Write the plan']);
        expect(result.current.selected).toBeNull();
    });

    it('holds the title focus for the node the canvas menu makes, until the panel takes it', async () => {
        const result = await openedBoard();

        await act(async () => { await result.current.addFlowNode('ai', { x: 0, y: 0 }); });
        expect(result.current.titleCaret).toBe(result.current.selected);

        act(() => { result.current.takeTitleCaret(); });
        expect(result.current.titleCaret).toBeNull();

        await act(async () => { await result.current.addFlowNode('ai', { x: 10, y: 10 }); });
        act(() => { result.current.select('t1'); });
        expect(result.current.titleCaret).toBeNull();
    });

    it('does not count a move as an opening, and keeps the flow node open through it', async () => {
        service = new FakeHybridflowClient(boardOf(
            node('t1', 'Write the plan', { spot: { x: 0, y: 0 } }),
            node('t2', 'Move me', { spot: { x: 400, y: 0 } }),
        ), HANDLE);
        const result = await openedBoard();

        act(() => { result.current.select('t2'); });
        const opened = result.current.openingId;
        act(() => { result.current.moveSpots(['t2'], 100, 50); });

        expect(result.current.selected).toBe('t2');
        expect(result.current.selectedFlowNode!.flowNode.spot).toEqual({ x: 500, y: 50 });
        expect(result.current.openingId).toBe(opened);
        expect(shape(result)).toEqual(['Write the plan', 'Move me']);
    });

    it('closes the panel on a flow node that is deleted', async () => {
        const result = await openedBoard();

        act(() => { result.current.select('t1'); });
        act(() => { result.current.removeFlowNode('t1'); });

        expect(result.current.selected).toBeNull();
        expect(result.current.selectedFlowNode).toBeNull();
    });
});

describe('Hybridflow – where a flow node stands', () => {
    it('says where a flow node stands when the panel says so', async () => {
        const result = await openedBoard();

        act(() => { result.current.setFlowNodeStatus('t1', 'done'); });
        expect(flowNodeById(result, 't1')!.status).toBe('done');

        act(() => { result.current.setFlowNodeStatus('t1', 'ready'); });
        expect(flowNodeById(result, 't1')!.status).toBe('ready');
    });
});

describe('Hybridflow – the nodes picked out', () => {
    it('holds exactly the nodes the box names', async () => {
        const result = await openedBoard();

        act(() => { result.current.toggleMark('t1'); });
        expect(result.current.marked).toEqual(['t1']);

        act(() => { result.current.setMarked(['t2', 't3']); });
        expect(result.current.marked).toEqual(['t2', 't3']);

        act(() => { result.current.clearMarks(); });
        expect(result.current.marked).toEqual([]);
    });
});

describe('Hybridflow – pasting nodes', () => {
    it('files the clipboard’s nodes at the end of the board and opens the first', async () => {
        const result = await openedBoard();

        const coming = [newFlowNode('Pasted one'), newFlowNode('Pasted two')];
        act(() => { result.current.insertFlowNodes(coming); });

        expect(shape(result)).toEqual(['Write the plan', 'Pasted one', 'Pasted two']);
        expect(result.current.selected).toBe(coming[0].id);
        await tick();
        expect(sent()).toEqual([`createFlowNodes ${service.summary.id} ${coming[0].id},${coming[1].id}`]);
    });
});

describe('interactive board gestures', () => {
    const start = async (...nodes: FlowNodeSpec[]) => {
        service.content = boardOf(...nodes);
        service.summary.chat = 'primary';
        const result = await openedBoard();
        const deliver = vi.fn();
        const events = new BoardEvents(deliver);
        act(() => result.current.setInteractive({
            boardId: service.summary.id, conversationId: 'primary', events, stop: () => events.stop(),
        }));
        return { result, deliver };
    };

    it('reports a creation once with the final title, position and size after leaving the card', async () => {
        const { result, deliver } = await start();
        await act(async () => { await result.current.addFlowNode('human', { x: 5, y: 10 }); });
        const id = result.current.selected!;
        act(() => {
            void result.current.editFlowNode(id, { title: 'Review', size: { w: 285, h: 79 } });
            result.current.moveSpots([id], 10, 20);
        });
        await tick(3000);
        expect(deliver).not.toHaveBeenCalled();
        act(() => result.current.select(null));
        await tick(999);
        expect(deliver).not.toHaveBeenCalled();
        await tick(1);
        expect(deliver).toHaveBeenCalledExactlyOnceWith([{
            type: 'node.created', node: expect.objectContaining({
                id, title: 'Review', spot: { x: 15, y: 30 }, size: { w: 285, h: 79 },
            }),
        }]);
    });

    it('keeps a slow final description in the creation event when the user leaves immediately', async () => {
        const { result, deliver } = await start();
        await act(async () => { await result.current.addFlowNode('human', { x: 1, y: 2 }); });
        const id = result.current.selected!;
        const saving = deferred<undefined>();
        vi.spyOn(service, 'patchFlowNode').mockReturnValueOnce(saving.promise);
        act(() => {
            void result.current.editFlowNodeBody(id, 'Read the draft.');
            result.current.select(null);
        });
        await tick(3000);
        expect(deliver).not.toHaveBeenCalled();
        saving.resolve(undefined);
        await tick(1000);
        expect(deliver).toHaveBeenCalledExactlyOnceWith([{
            type: 'node.created', node: expect.objectContaining({ id, body: 'Read the draft.' }),
        }]);
    });

    it('merges only local field changes, even across a store refresh during a description draft', async () => {
        const { result, deliver } = await start(node('a', 'First', { spot: { x: 7, y: 9 } }), node('b'));
        act(() => {
            result.current.select('a');
            void result.current.editFlowNodeBody('a', 'Typing');
        });
        service.elsewhere(() => boardOf(node('a', 'First', { spot: { x: 7, y: 9 }, status: 'done' }), node('b'), node('remote')));
        await tick();
        act(() => {
            void result.current.editFlowNodeBody('a', 'Final text');
            void result.current.editFlowNode('a', { title: 'Changed' });
            void result.current.editFlowNode('a', { title: 'First' });
            void result.current.editFlowNode('a', { spot: { x: 2, y: 9 }, size: { w: 200 } });
        });
        await tick(2000);
        expect(deliver).not.toHaveBeenCalled();
        act(() => result.current.select('b'));
        await tick(1000);
        expect(deliver).toHaveBeenCalledExactlyOnceWith([{ type: 'node.updated', nodeId: 'a', changes: {
            body: { before: '', after: 'Final text' },
            spot: { before: { x: 7, y: 9 }, after: { x: 2, y: 9 } },
            size: { before: null, after: { w: 200 } },
        } }]);
        act(() => result.current.select(null));
        await tick(2000);
        expect(deliver).toHaveBeenCalledTimes(1);
    });

    it('sends link additions from dragging and from the node editor, even while selected', async () => {
        const { result, deliver } = await start(node('g', 'Split', { type: 'gateway' }), node('a'), node('b'));
        act(() => {
            result.current.select('g');
            result.current.chainFlowNode('g', 'a');
        });
        await tick(720);
        act(() => {
            const onSuccess = result.current.selectedFlowNode!.flowNode.onSuccess;
            void result.current.editFlowNode('g', { onSuccess: { ...onSuccess, flowNodes: ['a', 'b'] } });
        });
        await tick(900);
        expect(deliver).not.toHaveBeenCalled();
        await tick(100);
        expect(deliver).toHaveBeenCalledExactlyOnceWith([
            { type: 'link.created', from: 'g', to: 'a' }, { type: 'link.created', from: 'g', to: 'b' },
        ]);
        act(() => result.current.select(null));
        await tick(1500);
        expect(deliver).toHaveBeenCalledTimes(1);
    });

    it('reports explicit layout changes and pasted workflow cards but skips automatic placement', async () => {
        const { result, deliver } = await start(node('a'));
        const before = { x: 15, y: 30 };
        const after = { x: 40, y: 75 };
        act(() => result.current.placeFlowNodes(new Map([['a', before]])));
        await tick(1500);
        expect(deliver).not.toHaveBeenCalled();
        Object.assign(service, {
            placeCards: async () => {
                service.content = boardOf(node('a', 'a', { spot: after }));
                return { placed: 1 };
            },
            pasteWorkflow: async () => {
                const pasted = node('pasted', 'Check', { workflow: 'w' });
                service.content = boardOf(node('a', 'a', { spot: after }), pasted);
                return { workflow: { id: 'w', name: 'Review' }, flowNodes: [pasted] };
            },
        });
        act(() => {
            result.current.applyLayout({ moves: [{ id: 'a', ifMatch: 1, spot: after }] }, vi.fn());
            void result.current.pasteWorkflow({ name: 'Review' });
        });
        await tick(1000);
        expect(deliver).toHaveBeenCalledExactlyOnceWith([
            { type: 'node.updated', nodeId: 'a', changes: { spot: { before, after } } },
            { type: 'node.created', node: expect.objectContaining({ id: 'pasted', title: 'Check', workflow: 'w' }) },
        ]);
    });

    it('reports deletion only after it succeeds and keeps only successful archives in a partial batch', async () => {
        const { result, deliver } = await start(node('a'), node('b'), node('c'));
        const removal = deferred<void>();
        vi.spyOn(service, 'deleteFlowNodes').mockReturnValueOnce(removal.promise);
        vi.spyOn(service, 'patchFlowNode').mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Conflict'));
        act(() => {
            void result.current.removeFlowNodes(['a']);
            void result.current.archiveFlowNodes(['b', 'c']);
        });
        await tick(2500);
        expect(deliver).not.toHaveBeenCalled();
        removal.resolve();
        await tick(1000);
        expect(deliver).toHaveBeenCalledExactlyOnceWith([
            { type: 'node.deleted', nodeId: 'a' }, { type: 'node.archived', nodeId: 'b' },
        ]);
    });

    it('tracks a group move per deselected card, then cancels pending messages and late saves on close', async () => {
        const spot = { x: 10, y: 10 };
        const { result, deliver } = await start(node('a', 'A', { spot }), node('b', 'B', { spot }));
        act(() => {
            result.current.setMarked(['a', 'b']);
            result.current.moveSpots(['a', 'b'], 15, 30);
        });
        await tick(1500);
        expect(deliver).not.toHaveBeenCalled();
        act(() => result.current.setMarked(['b']));
        await tick(1000);
        expect(deliver).toHaveBeenCalledExactlyOnceWith([{
            type: 'node.updated', nodeId: 'a', changes: { spot: { before: spot, after: { x: 25, y: 40 } } },
        }]);
        const late = deferred<void>();
        vi.spyOn(service, 'deleteFlowNodes').mockReturnValueOnce(late.promise);
        act(() => {
            result.current.clearMarks();
            void result.current.removeFlowNodes(['a']);
            result.current.closeBoard();
        });
        late.resolve();
        await tick(2000);
        expect(result.current.interactive).toBeNull();
        expect(deliver).toHaveBeenCalledTimes(1);
    });
});
