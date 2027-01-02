import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Spin } from 'antd';
import { message, NameDialog, useConfirmation, useDashboardConfig, useToolBars } from '@kiao-dashboard-core';
import { useHybridflow } from '../Hybridflow-ctx';
import { useBoardClipboard } from '../useBoardClipboard';
import { useLinkDrag } from '../useLinkDrag';
import { useSpotDrag } from '../useSpotDrag';
import { defaultChainRunName, usePlayFlowNode } from '../usePlayFlowNode';
import { useConfirmFlowNodeRemoval } from '../useConfirmFlowNodeRemoval';
import { useFlowNodeMove } from '../useFlowNodeMove';
import { useBoardsCatalog } from '../BoardsCatalog-ctx';
import { BOARD_ATTRIBUTE } from '../boardDom';
import { groupBoardsByFolder, type MoveTarget } from '../boardFolders';
import { revealNodeEditor } from '../boardRoute';
import { type FlowNodeSpot, type FlowNodeSize } from '@kiao-dashboard-kit/board-drawing';
import { filterFlowNodes } from '../boardFilter';
import { conversationIds } from '../boardOps';
import { useBoardControls } from '../BoardControls-ctx';
import { canPlay, canWorkOn, READY } from '../flowNodeStatus';
import { chains, isManualTask, isTask, isStartEvent, isWaitingEvent, usesSuccessorList, typeChanges, type FlowNodeType } from '../flowNodeType';
import { withSettings } from '../flowNodeSettings';
import { successFor } from '../flowNodeSuccess';
import { canAppendSuccessor } from '../flowConnections';
import { hasWork, isRunnable, FlowNode } from '../boardContent';
import { FLOW_NODE_TAB_ID, START_TASK_CONVERSATION_LABEL, WORKFLOW_TAB_ID } from '../constants';
import { workflowDeletion } from './workflowDeletion';
import { moveToBoardItem } from './moveToBoardItem';
import { BoardCanvas } from './BoardCanvas';
import type { FlowNodeChainProps, FlowNodeMenuProps, FlowNodeNextProps, FlowNodePlayProps, FlowNodeSessionLink, FlowNodeWorkProps } from './FlowNodeCard';
import { TaskConversationDialog } from './TaskConversationDialog';
import styles from '../Hybridflow.module.css';
import { useTerminalSessions } from '../terminals/TerminalSessions';
import { ChatConversationPreview } from '../conversations/ChatConversationPreview';
import { useShowChat } from '../conversations/ChatShow-ctx';
import { useConversationRegistry } from '../conversations/useChatConversations';

interface BoardProps {

    handle: string;
}

/** Whether the press carries the harness's modifier: Ctrl — and Cmd beside it, which is the same. */
const withMod = (event: { ctrlKey: boolean; metaKey: boolean }): boolean =>
    event.ctrlKey || event.metaKey;

/** One board, whole: every card where somebody put it, and an arrow from each card to the one it hands. */
export const Board: React.FC<BoardProps> = ({ handle }) => {
    const {
        board, content, error, loading, selected, select, openNode,
        marked, toggleMark, clearMarks, setMarked,
        selectedWorkflow, selectWorkflow,
        chainFlowNode, placeFlowNodes, moveSpots, applyLayout,
        addFlowNode, cloneFlowNode, editFlowNode,
        createWorkflow, moveWorkflow, removeWorkflows, setWorking,
    } = useHybridflow();
    const confirm = useConfirmation();
    const clipboard = useBoardClipboard();
    const toolBars = useToolBars();
    const { chatEnabled: harnessAvailable } = useDashboardConfig();
    const play = usePlayFlowNode();
    const confirmFlowNodeRemoval = useConfirmFlowNodeRemoval();
    const moveFlowNodes = useFlowNodeMove();
    const { catalog, error: catalogError, subscribe } = useBoardsCatalog();
    const showChat = useShowChat();
    const { sessions, open: openTerminal } = useTerminalSessions();
    const latestTerminal = useMemo(() => {
        const nodes = new Map<string, typeof sessions[number]>();
        for (const session of sessions) {
            if (session.boardId === (board?.id ?? handle) && !nodes.has(session.flowNodeId)) nodes.set(session.flowNodeId, session);
        }
        return nodes;
    }, [board?.id, handle, sessions]);

    useEffect(subscribe, [subscribe]);
    const moveTargets = useMemo(() => {
        if (!catalog) return;
        const available = catalog.boards.filter(entry => entry.id !== board?.id && !entry.archived);
        const { folders, topLevel } = groupBoardsByFolder(available, catalog.folders);
        return {
            folders: folders.filter(group => group.boards.length > 0),
            topLevel,
        };
    }, [catalog, board?.id]);
    const [movingWorkflows, setMovingWorkflows] = useState<string[]>([]);

    const createFlowNode = (type: FlowNodeType, spot: FlowNodeSpot, workflow = '') =>
        workflow ? addFlowNode(type, spot, workflow) : addFlowNode(type, spot);

    const everyFlowNode = useMemo(
        () => (content?.flowNodes ?? []).filter(flowNode => !flowNode.archived),
        [content]);
    const { registry } = useConversationRegistry(harnessAvailable && everyFlowNode.some(node =>
        node.type !== 'system-script' && conversationIds(node).length > 0));
    const conversationsById = useMemo(() => new Map(registry.map(conversation => [conversation.id, conversation])), [registry]);

    const { zoom, setZoom, filter } = useBoardControls();

    const shown = useMemo(() => filterFlowNodes(everyFlowNode, filter), [everyFlowNode, filter]);

    const markedShown = useMemo(() => {
        if (marked.length === 0) return [];
        const held = new Set(marked);
        return shown.filter(flowNode => held.has(flowNode.id)).map(flowNode => flowNode.id);
    }, [marked, shown]);

    const isMarked = useMemo(() => new Set(markedShown), [markedShown]);

    const workflowMembers = useMemo(() => {
        const members = new Map<string, string[]>();
        const file = (workflowId: string, flowNodeId: string) => {
            members.set(workflowId, [...(members.get(workflowId) ?? []), flowNodeId]);
        };
        for (const flowNode of everyFlowNode) {
            if (flowNode.workflow) file(flowNode.workflow, flowNode.id);
        }
        return members;
    }, [everyFlowNode]);

    const aimedAt = useCallback(
        (id: string): string[] => {
            const members = workflowMembers.get(id);
            if (members) return members;
            return isMarked.has(id) ? markedShown : [id];
        },
        [workflowMembers, isMarked, markedShown],
    );

    const [naming, setNaming] = useState<FlowNode | null>(null);
    const [conversationTask, setConversationTask] = useState<FlowNode | null>(null);
    const [conversationPreview, setConversationPreview] = useState<string | null>(null);
    useEffect(() => {
        setConversationTask(null);
        setConversationPreview(null);
    }, [handle]);

    const placed = useMemo(() => {
        const map = new Map<string, FlowNode>();
        everyFlowNode.forEach(flowNode => map.set(flowNode.id, flowNode));
        return map;
    }, [everyFlowNode]);

    const canLink = useCallback((from: string, to: string) =>
        canAppendSuccessor(content?.flowNodes ?? [], from, to), [content]);
    const link = useLinkDrag({ onLink: chainFlowNode, canLink });

    const onSpotMove = useCallback((flowNodeIds: string[], dx: number, dy: number) => {
        if (flowNodeIds.length === 1) clearMarks();
        moveSpots(flowNodeIds, dx, dy);
    }, [clearMarks, moveSpots]);

    const spotDrag = useSpotDrag({ onMove: onSpotMove, aimedAt, zoom });

    const onResize = useCallback((id: string, size: FlowNodeSize, spot: FlowNodeSpot) => {
        editFlowNode(id, { size, spot });
    }, [editFlowNode]);

    const openFlowNode = useCallback((flowNodeId: string) => {
        if (spotDrag.justDragged()) return;
        openNode(flowNodeId);
        revealNodeEditor(toolBars);
    }, [spotDrag, openNode, toolBars]);

    const openWorkflow = useCallback((workflowId: string) => {
        if (spotDrag.justDragged()) return;
        selectWorkflow(workflowId);
        toolBars.showTab(WORKFLOW_TAB_ID);
    }, [spotDrag, selectWorkflow, toolBars]);

    const moveWorkflowTo = async (id: string, target: MoveTarget) => {
        const workflow = content?.workflows.find(group => group.id === id);
        if (!workflow || movingWorkflows.includes(id)) return;
        const name = workflow.name || 'Untitled';
        setMovingWorkflows(held => [...held, id]);
        const hide = message.loading(`Moving “${name}” to “${target.name}”…`);
        try {
            if (await moveWorkflow(id, target.id)) message.success(`Moved “${name}” to “${target.name}”.`);
        } finally {
            hide();
            setMovingWorkflows(held => held.filter(workflowId => workflowId !== id));
        }
    };

    const deleteWorkflow = useCallback((id: string) => {
        const workflow = content?.workflows.find(group => group.id === id);
        if (!content || !workflow) return;
        confirm({
            ...workflowDeletion(workflow, content.flowNodes, board),
            onConfirm: () => removeWorkflows([id]),
        });
    }, [board, confirm, content, removeWorkflows]);

    const onFlowNodeKeyDown = useCallback((flowNode: FlowNode, event: React.KeyboardEvent<HTMLElement>): boolean => {
        if (withMod(event) && !event.shiftKey && !event.altKey && !event.repeat) {
            const key = event.key.toLowerCase();
            if (key === 'c' || key === 'x') {
                const selection = window.getSelection?.();
                if (selection && !selection.isCollapsed) return false;
                event.preventDefault();
                if (key === 'c') clipboard.copyFlowNodes(aimedAt(flowNode.id));
                else clipboard.cutFlowNodes(aimedAt(flowNode.id));
                return true;
            }
        }
        if (event.key === 'Delete') {
            event.preventDefault();
            if (!event.repeat) confirmFlowNodeRemoval(aimedAt(flowNode.id));
            return true;
        }
        // And the way back out of a selection made by mistake, without having to find the cards again to Ctrl-click them off one at a time.
        if (event.key === 'Escape' && markedShown.length > 0 && !spotDrag.dragging) {
            event.preventDefault();
            clearMarks();
            return true;
        }
        return false;
    }, [aimedAt, clearMarks, clipboard, confirmFlowNodeRemoval, spotDrag, markedShown]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (!withMod(event) || event.shiftKey || event.altKey || event.repeat) return;
            if (event.key.toLowerCase() !== 'v') return;
            const target = event.target as Element | null;
            if (target?.closest?.('input, textarea, select, .ant-modal-wrap')) return;
            if ((target as HTMLElement | null)?.isContentEditable) return;
            const onBoard = !!target?.closest?.(`[${BOARD_ATTRIBUTE}]`);
            const nowhere = target === document.body || target === document.documentElement
                || event.target === document;
            if (!onBoard && !nowhere) return;
            event.preventDefault();
            clipboard.paste();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [clipboard]);

    const clearSelection = useCallback(() => {
        if (selected !== null || selectedWorkflow !== null || marked.length > 0) select(null);
    }, [selected, selectedWorkflow, marked, select]);

    const boxAnchor = useRef<{ additive: boolean; held: string[] } | null>(null);

    const onBoxStart = useCallback((additive: boolean) => {
        boxAnchor.current = { additive, held: marked };
        if (!additive && (selected !== null || selectedWorkflow !== null)) select(null);
    }, [marked, selected, selectedWorkflow, select]);

    const onBoxChange = useCallback((flowNodeIds: string[]) => {
        const anchor = boxAnchor.current;
        if (!anchor?.additive) {
            setMarked(flowNodeIds);
            return;
        }
        const held = new Set(anchor.held);
        setMarked([...anchor.held, ...flowNodeIds.filter(id => !held.has(id))]);
    }, [setMarked]);

    const onBoxCancel = useCallback(() => {
        const anchor = boxAnchor.current;
        boxAnchor.current = null;
        if (anchor) setMarked(anchor.held);
    }, [setMarked]);

    const playProps = (flowNode: FlowNode): FlowNodePlayProps | null => {
        if (!harnessAvailable) return null;
        const on = play.runOn(flowNode.id);
        const { type } = flowNode;
        if (type !== 'ai' && type !== 'call' && type !== 'system-script' && !isStartEvent(type) && type !== 'limiter' && !isWaitingEvent(type)) {
            if (!on) return null;
            return { state: on.state, retryAt: on.retryAt, chainRun: on.name };
        }
        if (!on) {
            if (play.isStarting(flowNode.id)) return { state: 'starting' };
            if (flowNode.scheduleActive || !canPlay(flowNode.status, flowNode.type) || !isRunnable(flowNode, content) || !hasWork(flowNode)) return null;
            const chat = flowNode.repeatable ? flowNode.executionChat ?? '' : flowNode.chat;
            const resume = type === 'ai' && flowNode.status === 'interrupted' ? play.resumeOn(flowNode.id, chat) : undefined;
            return { state: 'idle', resuming: !!resume, onPlay: resume ?? (() => setNaming(flowNode)) };
        }
        return {
            state: on.state,
            retryAt: on.retryAt,
            chainRun: on.name,
            onStop: () => play.stop(on.id),
        };
    };

    const workProps = (flowNode: FlowNode): FlowNodeWorkProps | null => {
        if (!isManualTask(flowNode.type) || flowNode.archived ||
            !(canWorkOn(flowNode.status) || (flowNode.repeatable && flowNode.status === READY))) return null;
        return {
            onWork: () => {
                select(flowNode.id);
                if (flowNode.status !== 'running') editFlowNode(flowNode.id, { status: 'running' });
                setWorking(flowNode.id);
            },
        };
    };

    const nextProps = (flowNode: FlowNode): FlowNodeNextProps | null => {
        if (usesSuccessorList(flowNode.type)) {
            const titles = flowNode.onSuccess.flowNodes
                .map(id => placed.get(id))
                .filter((next): next is FlowNode => !!next)
                .map(next => next.title || 'Untitled');
            if (titles.length === 0) return null;
            return { title: titles.join(', ') };
        }
        const named = flowNode.onSuccess.flowNode ? placed.get(flowNode.onSuccess.flowNode) : undefined;
        if (!named) return null;
        return { title: named.title };
    };

    const chainProps = (flowNode: FlowNode): FlowNodeChainProps | null => {
        if (!harnessAvailable || !chains(flowNode.type)) return null;
        return {
            knobProps: link.knobProps(flowNode.id),
            source: link.source === flowNode.id,
            target: link.target === flowNode.id,
        };
    };

    const sessionLinks = (flowNode: FlowNode): FlowNodeSessionLink[] => {
        if (!harnessAvailable) return [];
        if (flowNode.type === 'system-script') {
            const session = latestTerminal.get(flowNode.id);
            return session ? [{
                id: session.id, title: session.title || session.runName, open: () => openTerminal(session),
            }] : [];
        }
        return conversationIds(flowNode).map(id => {
            const conversation = conversationsById.get(id);
            return {
                id,
                title: conversation?.title || id,
                archived: conversation?.archived,
                open: () => conversation?.archived ? setConversationPreview(id) : showChat(id),
            };
        });
    };

    const flowNodeMenu = (flowNode: FlowNode): FlowNodeMenuProps => ({
        onStartConversation: harnessAvailable && isTask(flowNode.type) ? () => setConversationTask(flowNode) : undefined,
        onClone: () => cloneFlowNode(flowNode.id),
        onConvertType: type => {
            const onSuccess = successFor(flowNode.onSuccess, type);
            editFlowNode(flowNode.id, {
                type,
                settings: withSettings(flowNode.settings, typeChanges(flowNode.settings, type)),
                ...(onSuccess === flowNode.onSuccess ? {} : { onSuccess }),
            });
        },
        onCreateWorkflow: () => {
            createWorkflow(aimedAt(flowNode.id).filter(id => placed.has(id)));
            toolBars.showTab(WORKFLOW_TAB_ID);
        },
        creating: aimedAt(flowNode.id).filter(id => placed.has(id)).length,
        onCopy: () => clipboard.copyFlowNodes(aimedAt(flowNode.id)),
        copying: aimedAt(flowNode.id).length,
        onCut: () => clipboard.cutFlowNodes(aimedAt(flowNode.id)),
        cutting: aimedAt(flowNode.id).length,
        onMove: target => {
            void moveFlowNodes(aimedAt(flowNode.id), target);
        },
        moving: aimedAt(flowNode.id).length,
        moveTargets,
        onRemove: () => confirmFlowNodeRemoval(aimedAt(flowNode.id)),
        removing: aimedAt(flowNode.id).length,
    });

    if (error && !content) return <div className={styles.empty}><Alert type="error" title={error} showIcon /></div>;
    if (loading || !content) return <div className={styles.empty}><Spin /></div>;

    return (
        <div className={styles.boardArea}>
            <BoardCanvas
                key={board?.id}
                handle={handle}
                boardGroup={board}
                applyLayout={applyLayout}
                shown={shown}
                flowNodes={everyFlowNode}
                workflows={content.workflows ?? []}
                selectedWorkflowId={selectedWorkflow}
                zoom={zoom}
                onZoomChange={setZoom}
                onPlace={placeFlowNodes}
                onAdd={async (type, spot, workflow) => {
                    if (await createFlowNode(type, spot, workflow)) toolBars.showTab(FLOW_NODE_TAB_ID);
                }}
                onPaste={clipboard.paste}
                onInstantiateHere={clipboard.instantiateHere}
                onOpenWorkflow={openWorkflow}
                onCopyWorkflow={clipboard.copyWorkflow}
                workflowMoveItem={id => moveToBoardItem({
                    targets: moveTargets,
                    onMove: target => { void moveWorkflowTo(id, target); },
                    disabled: movingWorkflows.includes(id),
                    emptyLabel: catalog ? undefined : catalogError ? 'Could not load boards' : 'Loading boards…',
                })}
                onDeleteWorkflow={deleteWorkflow}
                selectedFlowNodeId={marked.length ? null : selected}
                markedFlowNodeIds={isMarked}
                drag={spotDrag}
                flowNodePlay={playProps}
                flowNodeWork={workProps}
                flowNodeNext={nextProps}
                flowNodeChain={chainProps}
                flowNodeSessions={sessionLinks}
                flowNodeMenu={flowNodeMenu}
                onOpen={openFlowNode}
                onMark={toggleMark}
                onKeyDown={onFlowNodeKeyDown}
                onResize={onResize}
                onDeselect={clearSelection}
                onBoxStart={onBoxStart}
                onBoxChange={onBoxChange}
                onBoxCancel={onBoxCancel}
            />

            {link.source !== null && (
                <svg className={styles.chainLine} aria-hidden="true">
                    <line ref={link.lineRef} />
                </svg>
            )}

            {harnessAvailable && conversationTask && (
                <TaskConversationDialog handle={handle} node={conversationTask} title={START_TASK_CONVERSATION_LABEL}
                    forwardContent onClose={() => setConversationTask(null)} />
            )}

            {conversationPreview && (
                <Modal open title={conversationsById.get(conversationPreview)?.title || conversationPreview}
                    footer={null} onCancel={() => setConversationPreview(null)} width={820}>
                    <ChatConversationPreview conversationId={conversationPreview} />
                </Modal>
            )}

            <NameDialog
                open={naming !== null}
                title="Start a chain run"
                label="Chain run name"
                okText="Start"
                description={`Starts at “${naming?.title || 'Untitled'}” and plays the rest of the chain.`}
                initialName={defaultChainRunName}
                inputTestId="chain-run-name"
                allowEmpty
                onSubmit={name => { if (naming) play.play(naming.id, name); }}
                onClose={() => setNaming(null)}
            />
        </div>
    );
};
