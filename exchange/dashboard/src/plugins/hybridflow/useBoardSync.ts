import { useCallback, useEffect, useRef, useState } from 'react';
import { message } from '@kiao-dashboard-core';
import { mergeBoardContent } from './boardMerge';
import * as ops from './boardOps';
import { patchOf } from './boardWrites';
import { BoardSummary, useHybridflowClient, HybridflowClient, HybridflowError } from './service';
import { PendingBoardEdits, type PendingFields } from './pendingBoardEdits';
import { readBoardContent, readFlowNode, type FlowNode, type Workflow, type BoardContent } from './boardContent';

/** The open board, kept in step with the service. */
export interface BoardSync {

    board: BoardSummary | null;

    content: BoardContent | null;
    loading: boolean;

    error: string | null;

    apply: (
        change: (held: BoardContent) => BoardContent | null,
        write?: (client: HybridflowClient, handle: string, before: BoardContent, after: BoardContent) => Promise<unknown>,
    ) => Promise<boolean>;

    enqueueWrite: (
        write: (client: HybridflowClient, boardId: string) => Promise<unknown>,
        onError?: (message: string) => void,
    ) => Promise<boolean>;

    editFlowNode: (id: string, edit: ops.FlowNodeEdit) => Promise<boolean>;

    editWorkflow: (id: string, name: string) => Promise<boolean>;

    reload: (target?: string) => Promise<void>;
    updateBoardSummary: (board: BoardSummary) => void;
    waitForBoardWrites: () => Promise<boolean>;
}

/** How long to wait before watching again after the watch itself failed. */
const RETRY_AFTER_MS = 3000;

type BoardView = Pick<BoardSync, 'board' | 'content' | 'loading' | 'error'>;

interface BoardScope {
    readonly address: BoardAddress | null;
    readonly edits: PendingBoardEdits;
}

interface BoardSession extends BoardView {
    readonly scope: BoardScope;
    readonly base: BoardContent | null;
    readonly cursor: number;
}

const emptyView: BoardView = { board: null, content: null, loading: false, error: null };

export interface BoardAddress { readonly handle: string }

const newSession = (address: BoardAddress | null, loading: boolean): BoardSession => ({
    ...emptyView, scope: { address, edits: new PendingBoardEdits() }, base: null, cursor: 0, loading,
});

export const useBoardSync = (address: BoardAddress | null): BoardSync => {
    const client = useHybridflowClient();
    const [snapshot, setSnapshot] = useState(() => newSession(null, false));
    // Async callbacks need the latest session before React renders the next snapshot.
    const session = useRef(snapshot);

    const publish = useCallback((next: BoardSession) => {
        session.current = next;
        setSnapshot(next);
    }, []);

    // Each opening has its own scope, even when the handle is reused.
    const activeSession = useCallback((scope: BoardScope, signal?: AbortSignal) => {
        const current = session.current;
        return current.scope === scope && !signal?.aborted ? current : null;
    }, []);

    const fetchBoard = useCallback(async (scope: BoardScope, mode: 'open' | 'refresh', signal?: AbortSignal) => {
        const held = activeSession(scope, signal);
        const target = held?.board?.id ?? held?.scope.address?.handle;
        if (!client || !target) return;
        try {
            const dto = await client.board(target, signal);
            const current = activeSession(scope, signal);
            if (!current || (current.board && dto.board.id !== current.board.id)
                || (dto.cursor > 0 && dto.cursor < current.cursor)) return;
            const fetched = readBoardContent(dto);
            const { base, content } = current;
            publish({
                ...current,
                board: current.board && current.board.revision > dto.board.revision ? current.board : dto.board,
                base: fetched, cursor: dto.cursor, error: null,
                loading: mode === 'refresh' && current.loading,
                content: mode === 'refresh' && base && content
                    ? mergeBoardContent(base, content, fetched, scope.edits)
                    : fetched,
            });
        } catch (cause) {
            const current = activeSession(scope, signal);
            if (!current) return;
            const gone = cause instanceof HybridflowError && cause.gone;
            publish({
                ...current,
                ...(gone ? { base: null, content: null } : {}),
                error: gone ? 'There is no board at this address.' : cause instanceof Error ? cause.message : String(cause),
                loading: mode === 'refresh' && current.loading,
            });
        }
    }, [client, activeSession, publish]);

    useEffect(() => {
        const next = newSession(address, !!address && !!client);
        publish(next);
        if (!next.loading) return;
        const controller = new AbortController();
        void fetchBoard(next.scope, 'open', controller.signal);
        return () => controller.abort();
    }, [address, client, fetchBoard, publish]);

    const { board, content, loading, error } = snapshot.scope.address === address
        ? snapshot
        : { ...emptyView, loading: !!address };
    const boardId = board?.id;
    useEffect(() => {
        if (!client || !boardId) return;
        const { scope } = session.current;
        const controller = new AbortController();
        const { signal } = controller;
        const watch = async () => {
            while (true) {
                const current = activeSession(scope, signal);
                if (!current) return;
                try {
                    const answer = await client.changes(boardId, current.cursor, { wait: true, signal });
                    const latest = activeSession(scope, signal);
                    if (!latest) return;
                    // Advancing a watch cursor alone leaves the rendered snapshot in place.
                    session.current = { ...latest, cursor: Math.max(latest.cursor, answer.cursor) };
                    if (answer.changes.length > 0) await fetchBoard(scope, 'refresh', signal);
                } catch (cause) {
                    if (!activeSession(scope, signal)
                        || (cause instanceof DOMException && cause.name === 'AbortError')) return;
                    await new Promise(resolve => setTimeout(resolve, RETRY_AFTER_MS));
                }
            }
        };
        void watch();
        return () => controller.abort();
    }, [client, address, boardId, fetchBoard, activeSession]);

    const queue = useRef<Promise<boolean>>(Promise.resolve(true));

    const waitForBoardWrites = useCallback(async () => {
        const pending = queue.current;
        const saved = await pending;
        if (!saved && queue.current === pending) queue.current = Promise.resolve(true);
        return saved;
    }, []);

    const enqueueWrite = useCallback<BoardSync['enqueueWrite']>((write, onError) => {
        const { board, scope } = session.current;
        if (!client || !board) return Promise.resolve(false);
        queue.current = queue.current
            .then(async () => {
                await write(client, board.id);
                return true;
            })
            .catch(async cause => {
                const said = cause instanceof Error ? cause.message : String(cause);
                if (onError) onError(said);
                else message.error(`The board could not be written: ${said}`);
                const current = activeSession(scope);
                if (current) {
                    publish({ ...current, error: said });
                    await fetchBoard(scope, 'refresh');
                }
                return false;
            });
        return queue.current;
    }, [client, fetchBoard, activeSession, publish]);

    const apply = useCallback<BoardSync['apply']>((change, write) => {
        const current = session.current;
        const held = current.content;
        if (!held) return Promise.resolve(false);
        const next = change(held);
        if (!next) return Promise.resolve(false);
        publish({ ...current, content: next });
        if (!write) return Promise.resolve(false);
        return enqueueWrite((client, boardId) => write(client, boardId, held, next));
    }, [enqueueWrite, publish]);

    const editItem = useCallback(<T extends FlowNode | Workflow>(
        pending: PendingFields<T>, fields: readonly (keyof T)[],
        change: (held: BoardContent) => BoardContent | null, item: (content: BoardContent) => T | null,
        write: (client: HybridflowClient, target: string) => Promise<T | null>,
    ) => {
        const { scope } = session.current;
        let acknowledge: (saved: T | null) => void;
        return apply(held => {
            const next = change(held);
            if (next) acknowledge = pending.begin(item(next)!, fields);
            return next;
        }, async (client, target) => {
            let saved: T | null = null;
            try {
                saved = await write(client, target);
            } finally {
                acknowledge(saved);
            }
            // The watch may already have delivered a later revision of this item.
            const current = activeSession(scope);
            if (!current?.base || !current.content || saved?.revision === undefined) return;
            const observed = item(current.base);
            if (observed?.revision !== undefined && observed.revision >= saved.revision) {
                const content = mergeBoardContent(current.base, current.content, current.base, scope.edits);
                publish({ ...current, content });
            }
        });
    }, [apply, activeSession, publish]);

    const editFlowNode = useCallback<BoardSync['editFlowNode']>((id, edit) => {
        const { resetPasses, ...fields } = edit;
        return editItem(session.current.scope.edits.flowNodes, Object.keys(fields) as (keyof FlowNode)[],
            held => ops.editFlowNode(held, id, edit), next => ops.findFlowNode(next, id)?.flowNode ?? null,
            async (client, target) => readFlowNode(await client.patchFlowNode(target, id, patchOf(edit))));
    }, [editItem]);

    const editWorkflow = useCallback<BoardSync['editWorkflow']>((id, name) =>
        editItem(session.current.scope.edits.workflows, ['name'],
            held => ops.editWorkflow(held, id, name), next => ops.findWorkflow(next, id),
            async (client, target) => await client.patchWorkflow(target, id, { name }) ?? null),
    [editItem]);

    const reload = useCallback(async (target?: string) => {
        const { board, scope } = session.current;
        if (target === undefined || target === board?.slug || target === (board?.id ?? scope.address?.handle)) {
            await fetchBoard(scope, 'refresh');
        }
    }, [fetchBoard]);

    const updateBoardSummary = useCallback((saved: BoardSummary) => {
        const current = session.current;
        if (current.board?.id === saved.id && current.board.revision <= saved.revision) {
            publish({ ...current, board: saved });
        }
    }, [publish]);

    return { board, content, loading, error, apply, enqueueWrite, editFlowNode, editWorkflow, reload, updateBoardSummary, waitForBoardWrites };
};
