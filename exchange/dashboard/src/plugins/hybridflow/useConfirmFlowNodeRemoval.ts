import { useCallback } from 'react';
import { useConfirmation } from '@kiao-dashboard-core';
import { flowNodeTitles } from './flowNodeTitles';
import { removalActions } from './removalActions';
import { useFlowNodeRemoval } from './useFlowNodeRemoval';

const consequences = 'Archiving frees the connections and keeps the history. Deleting permanently removes the nodes.';

export const useConfirmFlowNodeRemoval = (): ((flowNodeIds: string[]) => void) => {
    const confirm = useConfirmation();
    const removal = useFlowNodeRemoval();

    return useCallback(flowNodeIds => {
        const request = removal(flowNodeIds);
        if (!request) return;
        const { nodes, archive, remove } = request;
        const titles = flowNodeTitles(nodes);
        confirm({
            title: nodes.length === 1 ? `Remove ${titles}?` : `Remove these ${nodes.length} nodes?`,
            description: nodes.length === 1 ? consequences : `${titles}. ${consequences}`,
            ...removalActions({ archive: nodes.some(({ flowNode }) => !flowNode.archived) ? archive : undefined, remove }),
        });
    }, [confirm, removal]);
};
