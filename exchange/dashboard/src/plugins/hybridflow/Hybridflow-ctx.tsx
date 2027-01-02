import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { loadTaskDescriptionFooter, message, useWorkerClient } from '@kiao-dashboard-core';
import * as ops from './boardOps';
import * as writes from './boardWrites';
import { parseHybridflowLink } from 'kiao-worker/utils';
import { boardUrl } from './boardRoute';
import type { BoardSession } from './interactive/boardSession';
import { useBoardSync, type BoardAddress } from './useBoardSync';
import { useConfirmWorkflowFolderDeletion } from './useConfirmWorkflowFolderDeletion';
import { FlowNodeEdit } from './boardOps';
import { BoardSummary } from './service';
import { FlowNodeSpot } from '@kiao-dashboard-kit/board-drawing';
import { readLimiter } from './flowNodeLimiter';
import { readSystemScript } from './flowNodeSystemScript';
import { readRepeatable, FlowNodeStatus } from './flowNodeStatus';
import { isTask, newFlowNodeSettings, FlowNodeType } from './flowNodeType';
import type { BoardDisplay, BoardPatchDto, ContextGroup, GroupPatchDto, LayoutMove, LayoutSelection } from './service/types';
import {
    newFlowNode, newId, readBoardContent, BoardContent, FlowNode, Workflow,
} from './boardContent';

export type GroupPatch = GroupPatchDto & { folder?: string };
export type GroupEdit = GroupPatch | ((current: ContextGroup) => GroupPatch | null);

interface HybridflowValue {
    interactive: BoardSession | null;
    setInteractive: (session: BoardSession | null) => void;
    content: BoardContent | null;

    board: BoardSummary | null;
    handle: string | null;
    error: string | null;
    loading: boolean;
    selected: string | null;
    select: (flowNodeId: string | null) => void;
    openNode: (nodeId: string) => void;
    selectFromRoute: (nodeId: string | null) => void;

    marked: string[];
    toggleMark: (flowNodeId: string) => void;
    clearMarks: () => void;
    setMarked: (flowNodeIds: string[]) => void;

    openingId: number;
    selectedFlowNode: ops.FlowNodeAt | null;
    selectedWorkflow: string | null;
    selectWorkflow: (workflow: string | null) => void;
    selectedWorkflowGroup: Workflow | null;
    working: string | null;
    setWorking: (flowNodeId: string | null) => void;
    openBoard: (handle: string) => void;

    reloadBoard: (handle?: string) => Promise<void>;
    updateBoardSummary: (board: BoardSummary) => void;
    waitForBoardWrites: () => Promise<boolean>;
    closeBoard: () => void;
    chainFlowNode: (fromId: string, toId: string | null) => void;
    placeFlowNodes: (spots: Map<string, FlowNodeSpot>) => void;
    applyLayout: (request: LayoutSelection | { moves: LayoutMove[] }, onError: (message: string) => void) => void;
    moveSpots: (flowNodeIds: string[], dx: number, dy: number) => void;

    editBoardSettings: (patch: Pick<BoardPatchDto, 'status' | 'linkStyle' | 'aiDefaults'> & BoardDisplay) => Promise<boolean>;
    setFlowNodeStatus: (flowNodeId: string, status: FlowNodeStatus) => void;

    addFlowNode: (type: FlowNodeType, spot: FlowNodeSpot, workflow?: string, agent?: string) => Promise<boolean>;
    editFlowNode: (flowNodeId: string, edit: FlowNodeEdit) => Promise<boolean>;
    editFlowNodeBody: (flowNodeId: string, body: string) => Promise<boolean>;
    removeFlowNode: (flowNodeId: string) => void;
    removeFlowNodes: (flowNodeIds: string[]) => Promise<boolean>;
    archiveFlowNodes: (flowNodeIds: string[]) => Promise<boolean>;
    unarchiveFlowNodes: (flowNodeIds: string[]) => void;

    insertFlowNodes: (flowNodes: FlowNode[]) => void;

    cloneFlowNode: (flowNodeId: string) => void;

    createWorkflow: (flowNodeIds: string[]) => void;
    pasteWorkflow: (clipboard: Record<string, unknown>, spot?: FlowNodeSpot) => Promise<boolean>;
    moveWorkflow: (workflowId: string, destinationBoardId: string) => Promise<boolean>;

    editWorkflow: (workflowId: string, name: string) => void;
    editGroup: (workflowId: string | null, edit: GroupEdit) => Promise<boolean>;
    removeWorkflows: (workflowIds: string[]) => void;

    titleCaret: string | null;
    takeTitleCaret: () => void;
}

const HybridflowContext = createContext<HybridflowValue | null>(null);

export const useHybridflow = (): HybridflowValue => {
    const context = useContext(HybridflowContext);
    if (!context) throw new Error('useHybridflow must be used within a HybridflowProvider');
    return context;
};

/** Holds board state for the app lifetime. */
export const HybridflowProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const navigate = useNavigate();
    const worker = useWorkerClient();
    const linkedNodeId = parseHybridflowLink(useLocation().pathname.replace(/\/$/, ''))?.flowNodeId ?? null;
    const [interactive, setInteractive] = useState<BoardSession | null>(null);
    const events = interactive?.events;
    const [boardAddress, setBoardAddress] = useState<BoardAddress | null>(null);
    const [selected, setSelected] = useState<string | null>(null);
    const [selectedWorkflow, setSelectedWorkflow] = useState<string | null>(null);
    const [marked, setMarked] = useState<string[]>([]);
    const [openingId, setOpeningId] = useState(0);
    const [working, setWorking] = useState<string | null>(null);
    const [titleCaret, setTitleCaret] = useState<string | null>(null);

    const {
        board, content, loading, error, apply, enqueueWrite, editFlowNode, editFlowNodeBody, editWorkflow,
        reload, updateBoardSummary, waitForBoardWrites,
    } = useBoardSync(boardAddress, events);

    // The toolbar can unmount while Conversations is in front. The open board owns the session.
    useLayoutEffect(() => () => interactive?.stop(), [interactive]);
    useLayoutEffect(() => {
        if (!interactive) return;
        if (!content || board?.id !== interactive.boardId || board.chat !== interactive.conversationId) {
            setInteractive(null);
        }
    }, [interactive, board, content]);
    useLayoutEffect(() => {
        events?.select(marked.length ? marked : selected ? [selected] : []);
    }, [events, selected, marked]);
    const confirmWorkflowFolderDeletion = useConfirmWorkflowFolderDeletion();
    const handle = board?.slug ?? boardAddress?.handle ?? null;

    const selectFromRoute = useCallback((flowNodeId: string | null) => {
        setSelected(flowNodeId);
        setSelectedWorkflow(null);
        setOpeningId(id => id + 1);
        setTitleCaret(null);
        setMarked([]);
    }, []);

    const leaveNodeUrl = useCallback(() => {
        if (linkedNodeId && handle) navigate(boardUrl(handle), { replace: true });
    }, [linkedNodeId, handle, navigate]);

    const openNode = useCallback((nodeId: string) => {
        if (!board) return;
        // Let the route commit before showing the new card. Back can follow a click immediately.
        if (nodeId !== linkedNodeId) navigate(boardUrl(board.slug, nodeId));
        else selectFromRoute(nodeId);
    }, [board, linkedNodeId, navigate, selectFromRoute]);

    // Creation and paste need synchronous selection to retain the title caret.
    const select = useCallback((flowNodeId: string | null) => {
        if (flowNodeId && board && flowNodeId !== linkedNodeId) {
            navigate(boardUrl(board.slug, flowNodeId));
        } else if (!flowNodeId) {
            leaveNodeUrl();
        }
        selectFromRoute(flowNodeId);
    }, [board, linkedNodeId, navigate, leaveNodeUrl, selectFromRoute]);

    const selectWorkflow = useCallback((workflow: string | null) => {
        leaveNodeUrl();
        setSelectedWorkflow(workflow);
        setSelected(null);
        setTitleCaret(null);
        setMarked([]);
    }, [leaveNodeUrl]);

    const toggleMark = useCallback((flowNodeId: string) => {
        setMarked(held => {
            const from = held.length > 0 ? held : [selected].filter((id): id is string => !!id);
            return from.includes(flowNodeId) ? from.filter(id => id !== flowNodeId) : [...from, flowNodeId];
        });
    }, [selected]);

    const clearMarks = useCallback(() => setMarked([]), []);

    const setMarkedIds = useCallback((flowNodeIds: string[]) => setMarked([...flowNodeIds]), []);

    const forget = useCallback((gone: Set<string>) => {
        setMarked(held => (held.some(id => gone.has(id)) ? held.filter(id => !gone.has(id)) : held));
    }, []);

    const takeTitleCaret = useCallback(() => setTitleCaret(null), []);

    const resetBoardSelection = useCallback(() => {
        selectFromRoute(null);
        setWorking(null);
    }, [selectFromRoute]);

    const openBoard = useCallback((next: string) => {
        if (next === handle || next === board?.id) return;
        setBoardAddress({ handle: next });
        resetBoardSelection();
    }, [handle, board?.id, resetBoardSelection]);

    const closeBoard = useCallback(() => {
        setBoardAddress(null);
        resetBoardSelection();
    }, [resetBoardSelection]);

    const reloadBoard = reload;

    const chainFlowNode = useCallback((fromId: string, toId: string | null) => {
        const target = toId === fromId ? null : toId;
        apply(held => ops.chainFlowNode(held, fromId, target),
            (client, board) => client.chainFlowNode(board, fromId, target ?? ''));
    }, [apply]);

    const placeFlowNodes = useCallback((spots: Map<string, FlowNodeSpot>) => {
        apply(held => ops.placeFlowNodes(held, spots), writes.writeSpots([...spots.keys()]), { report: false });
    }, [apply]);

    const applyLayout = useCallback<HybridflowValue['applyLayout']>((request, onError) => {
        void enqueueWrite(async (client, target) => {
            const { moves } = 'moves' in request ? request : await client.planSerpentine(target, request);
            if (moves.length) {
                await client.placeCards(target, moves);
                if (events && content) {
                    const placed = ops.placeFlowNodes(content, new Map(moves.map(move => [move.id, move.spot])));
                    if (placed) events.saved(content, placed);
                }
                await reload(target);
            }
        }, onError);
    }, [enqueueWrite, reload, events, content]);

    const moveSpots = useCallback((flowNodeIds: string[], dx: number, dy: number) => {
        apply(held => ops.moveSpots(held, flowNodeIds, dx, dy), writes.writeSpots(flowNodeIds, events), { report: false });
    }, [apply, events]);

    const removeFlowNodes = useCallback((flowNodeIds: string[]) => {
        const saved = apply(held => ops.removeFlowNodes(held, flowNodeIds),
            async (client, target, before, after) => {
                await client.deleteFlowNodes(target, flowNodeIds);
                if (events) for (const node of ops.flowNodesNamed(before, flowNodeIds)) events.removed(node.id, 'node.deleted');
                const removed = await writes.writeDeleteWorkflows({ allowMissing: true })(client, target, before, after);
                confirmWorkflowFolderDeletion(removed, before.flowNodes, board);
            }, { report: false });
        const gone = new Set(flowNodeIds);
        if (linkedNodeId && gone.has(linkedNodeId)) leaveNodeUrl();
        setSelected(prev => (prev && gone.has(prev) ? null : prev));
        forget(gone);
        return saved;
    }, [apply, board, confirmWorkflowFolderDeletion, forget, linkedNodeId, leaveNodeUrl, events]);

    const removeFlowNode = useCallback((flowNodeId: string) => removeFlowNodes([flowNodeId]), [removeFlowNodes]);

    const archiveFlowNodes = useCallback((flowNodeIds: string[]) => {
        const saved = apply(held => {
            const archived = ops.archiveFlowNodes(held, flowNodeIds);
            return archived && ops.liveBoard(archived);
        },
            async (client, board, before) => {
                for (const node of ops.flowNodesNamed(before, flowNodeIds)) {
                    if (node.archived) continue;
                    await client.patchFlowNode(board, node.id, { archived: true });
                    events?.removed(node.id, 'node.archived');
                }
            }, { report: false });
        const gone = new Set(flowNodeIds);
        if (linkedNodeId && gone.has(linkedNodeId)) leaveNodeUrl();
        setSelected(prev => (prev && gone.has(prev) ? null : prev));
        forget(gone);
        return saved;
    }, [apply, forget, linkedNodeId, leaveNodeUrl, events]);

    const unarchiveFlowNodes = useCallback((flowNodeIds: string[]) => {
        void enqueueWrite(async (client, board) => {
            for (const id of flowNodeIds) await client.patchFlowNode(board, id, { archived: false });
            await reload(board);
        });
    }, [enqueueWrite, reload]);

    const pasteWorkflow = useCallback((clipboard: Record<string, unknown>, spot?: FlowNodeSpot) =>
        apply(held => held, async (client, board) => {
            const pasted = await client.pasteWorkflow(board, clipboard, spot);
            if (events) for (const node of readBoardContent(pasted).flowNodes) events.created(node);
            await reload(board);
        }), [apply, reload, events]);

    const creationTarget = useRef({ boardAddress, board, content, select });
    creationTarget.current = { boardAddress, board, content, select };

    const moveWorkflow = useCallback<HybridflowValue['moveWorkflow']>((id, destination) => {
        const members = new Set((content?.flowNodes ?? []).filter(node => node.workflow === id).map(node => node.id));
        return enqueueWrite(async (client, source) => {
            await client.moveWorkflow(source, id, destination);
            if (creationTarget.current.boardAddress === boardAddress) {
                setSelectedWorkflow(current => current === id ? null : current);
                setSelected(current => current && members.has(current) ? null : current);
                forget(members);
            }
            await reload(source);
        }, error => message.error(`Could not move the workflow. ${error}`));
    }, [boardAddress, content, enqueueWrite, forget, reload]);

    const addFlowNode = useCallback<HybridflowValue['addFlowNode']>(async (type, spot, workflow = '', agent = '') => {
        let footer = '';
        if (isTask(type) && type !== 'call') {
            try {
                footer = await loadTaskDescriptionFooter(worker);
            } catch (cause) {
                console.error('Could not load the task description footer', cause);
                if (creationTarget.current.boardAddress === boardAddress) {
                    message.warning('Could not load the task description footer. Check Tools → Configuration.');
                }
            }
        }
        // The configuration read can outlast the board opening that initiated it.
        const target = creationTarget.current;
        if (target.boardAddress !== boardAddress || !target.content) return false;

        const body = footer.trim() ? `\n\n${footer}` : '';
        const flowNode: FlowNode = {
            ...newFlowNode('', body, newFlowNodeSettings(type, target.board?.aiDefaults, agent)), type, spot, workflow,
            repeatable: readRepeatable(type),
            ...(type === 'limiter' ? readLimiter({}) : {}),
            ...(type === 'system-script' ? readSystemScript({}) : {}),
        };
        apply(held => ops.insertFlowNodes(held, [flowNode]), writes.writeCreate([flowNode]));
        target.select(flowNode.id);
        setTitleCaret(flowNode.id);
        return true;
    }, [apply, boardAddress, worker]);

    const createWorkflow = useCallback((flowNodeIds: string[]) => {
        const workflow: Workflow = { id: newId(), name: '' };
        let members: string[] = [];
        apply(held => {
            members = ops.flowNodesNamed(held, flowNodeIds).map(flowNode => flowNode.id);
            if (members.length === 0) return null;
            return ops.groupFlowNodes(held, workflow, members);
        }, (client, board, before, after) =>
            writes.writeCreateWorkflow(workflow, members)(client, board, before, after));
        if (members.length > 0) {
            selectWorkflow(workflow.id);
            setTitleCaret(workflow.id);
        }
    }, [apply, selectWorkflow]);

    const editBoardSettings = useCallback<HybridflowValue['editBoardSettings']>(patch =>
        enqueueWrite(async (client, target) => {
            updateBoardSummary(await client.patchBoard(target, patch));
        }), [enqueueWrite, updateBoardSummary]);

    const editGroup = useCallback<HybridflowValue['editGroup']>((workflowId, edit) => {
        return enqueueWrite(async (client, target) => {
            // List edits use the current revision. Independent value patches merge by key.
            let patch: GroupPatch | null;
            let revision: number | undefined;
            if (typeof edit === 'function') {
                const current = workflowId ? await client.workflow(target, workflowId) : (await client.board(target)).board;
                patch = edit(current);
                revision = current.revision;
            } else {
                patch = edit;
            }
            if (!patch) return;
            const { folder, ...fields } = patch;
            if (workflowId) {
                await client.patchWorkflow(target, workflowId, { ...fields, workflowFolder: folder }, revision);
            } else {
                await client.patchBoard(target, { ...fields, boardFolder: folder }, revision);
            }
            await reload(target);
        });
    }, [enqueueWrite, reload]);

    const removeWorkflows = useCallback((workflowIds: string[]) => {
        apply(held => ops.removeWorkflows(held, workflowIds),
            async (client, target, before, after) => {
                const removed = await writes.writeDeleteWorkflows()(client, target, before, after);
                confirmWorkflowFolderDeletion(removed, before.flowNodes, board);
            });
        const gone = new Set(workflowIds);
        setSelectedWorkflow(prev => (prev && gone.has(prev) ? null : prev));
    }, [apply, board, confirmWorkflowFolderDeletion]);

    const insertFlowNodes = useCallback((flowNodes: FlowNode[]) => {
        if (flowNodes.length === 0) return;
        apply(held => ops.insertFlowNodes(held, flowNodes), writes.writeCreate(flowNodes));
        select(flowNodes[0].id);
    }, [apply, select]);

    const cloneFlowNode = useCallback((flowNodeId: string) => {
        let copy: FlowNode | null = null;
        apply(held => {
            const done = ops.cloneFlowNode(held, flowNodeId);
            if (!done) return null;
            copy = done.flowNode;
            return done.content;
        }, (client, board, before, after) => (copy
            ? writes.writeCreate([copy])(client, board, before, after)
            : Promise.resolve()));
        if (copy) select((copy as FlowNode).id);
    }, [apply, select]);

    const setFlowNodeStatus = useCallback((flowNodeId: string, status: FlowNodeStatus) => {
        apply(held => ops.setFlowNodeStatus(held, flowNodeId, status),
            (client, board) => client.patchFlowNode(board, flowNodeId, { status }));
    }, [apply]);

    const selectedFlowNode = useMemo(() => {
        if (!content || !selected) return null;
        const at = ops.findFlowNode(content, selected);
        return at && !at.flowNode.archived ? at : null;
    }, [content, selected]);

    const selectedWorkflowGroup = useMemo(
        () => content && selectedWorkflow ? ops.findWorkflow(content, selectedWorkflow) : null,
        [content, selectedWorkflow],
    );

    const value = useMemo(() => ({
        content, board, handle, error, loading, selected, select, openNode, selectFromRoute, openingId, selectedFlowNode,
        selectedWorkflow, selectWorkflow, selectedWorkflowGroup,
        interactive, setInteractive, working, setWorking,
        marked, toggleMark, clearMarks, setMarked: setMarkedIds,
        titleCaret, takeTitleCaret,
        openBoard, closeBoard, reloadBoard, updateBoardSummary, waitForBoardWrites,
        chainFlowNode, placeFlowNodes, moveSpots, applyLayout, editBoardSettings, setFlowNodeStatus,
        addFlowNode, editFlowNode, editFlowNodeBody, removeFlowNode, removeFlowNodes, archiveFlowNodes, unarchiveFlowNodes,
        insertFlowNodes, cloneFlowNode,
        createWorkflow, pasteWorkflow, moveWorkflow, editWorkflow, editGroup,
        removeWorkflows,
    }), [
        content, board, handle, error, loading, selected, select, openNode, selectFromRoute, openingId, selectedFlowNode,
        selectedWorkflow, selectWorkflow, selectedWorkflowGroup,
        interactive, working,
        marked, toggleMark, clearMarks, setMarkedIds,
        titleCaret, takeTitleCaret,
        openBoard, closeBoard, reloadBoard, updateBoardSummary, waitForBoardWrites,
        chainFlowNode, placeFlowNodes, moveSpots, applyLayout, editBoardSettings, setFlowNodeStatus,
        addFlowNode, editFlowNode, editFlowNodeBody, removeFlowNode, removeFlowNodes, archiveFlowNodes, unarchiveFlowNodes,
        insertFlowNodes, cloneFlowNode,
        createWorkflow, pasteWorkflow, moveWorkflow, editWorkflow, editGroup,
        removeWorkflows,
    ]);

    return <HybridflowContext.Provider value={value}>{children}</HybridflowContext.Provider>;
};
