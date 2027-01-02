/** Archive flow nodes while keeping their records on the board. */

import { useCallback } from 'react';
import { useConfirmation } from '@kiao-dashboard-core';
import { flowNodeTitles } from './flowNodeTitles';
import { useFlowNodeRemoval } from './useFlowNodeRemoval';

export const useFlowNodeArchive = (): ((flowNodeIds: string[]) => void) => {
    const removal = useFlowNodeRemoval();
    const confirm = useConfirmation();

    return useCallback((flowNodeIds: string[]) => {
        const removalRequest = removal(flowNodeIds);
        if (!removalRequest) return;
        const going = removalRequest.nodes.filter(({ flowNode }) => !flowNode.archived);
        if (!going.length) return;

        const alone = going.length === 1;
        confirm({
            title: alone
                ? `Archive ${flowNodeTitles(going)}?`
                : `Archive ${going.length} nodes?`,
            description: alone
                ? 'Archiving frees its connections and keeps its history.'
                : `Archiving ${flowNodeTitles(going)} frees their connections and keeps their history.`,
            confirmText: 'Archive',
            danger: false,
            onConfirm: removalRequest.archive,
        });
    }, [confirm, removal]);
};
