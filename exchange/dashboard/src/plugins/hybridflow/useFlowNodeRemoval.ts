import { useCallback, useRef } from 'react';
import { useConfirmLinkedSessionRemoval } from './useConfirmLinkedSessionRemoval';
import { findFlowNode, FlowNodeAt } from './boardOps';
import { useHybridflow } from './Hybridflow-ctx';

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface FlowNodeRemoval {

    nodes: FlowNodeAt[];

    remove: () => Promise<void>;
    archive: () => Promise<void>;
}

/** Resolves against the current board; returns null if no requested ids remain. */
export const useFlowNodeRemoval = (): ((flowNodeIds: string[]) => FlowNodeRemoval | null) => {
    const { board, content, removeFlowNodes, archiveFlowNodes } = useHybridflow();
    const askLinkedSessions = useConfirmLinkedSessionRemoval();

    const held = useRef({ content, boardId: board?.id });
    held.current = { content, boardId: board?.id };

    return useCallback((flowNodeIds: string[]) => {
        const { content, boardId } = held.current;
        if (!content) return null;
        const nodes = [...new Set(flowNodeIds)]
            .map(flowNodeId => findFlowNode(content, flowNodeId))
            .filter((at): at is FlowNodeAt => at !== null);
        if (nodes.length === 0) return null;
        const ids = nodes.map(({ flowNode }) => flowNode.id);

        const change = async (action: 'archive' | 'delete') => {
            // Resolve against the current board again after the dialog or clipboard write.
            const { content: current, boardId: currentBoardId } = held.current;
            if (!current || currentBoardId !== boardId) return;
            const targets = ids.map(id => findFlowNode(current, id))
                .filter((at): at is FlowNodeAt => at !== null && (action === 'delete' || !at.flowNode.archived));
            if (!targets.length) return;
            const changeNodes = action === 'archive' ? archiveFlowNodes : removeFlowNodes;
            if (await changeNodes(targets.map(({ flowNode }) => flowNode.id))) {
                await askLinkedSessions(current, targets, action, boardId);
            }
        };
        return {
            nodes,
            remove: () => change('delete'),
            archive: () => change('archive'),
        };
    }, [archiveFlowNodes, askLinkedSessions, removeFlowNodes]);
};
