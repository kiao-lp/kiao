import type { BoardGroup } from './service/types';
import { useCallback } from 'react';
import { useConfirmation, useRefreshFileList, useWorkerClient } from '@kiao-dashboard-core';
import { dcmsLinkOf, storePathOf } from 'kiao-worker/utils';
import type { FlowNode, Workflow } from './boardContent';
import { resolveWorkflowFolder, roleValues } from './nodeContext';

export const useConfirmWorkflowFolderDeletion = () => {
    const confirm = useConfirmation();
    const client = useWorkerClient();
    const refreshFileList = useRefreshFileList();

    return useCallback((workflows: Workflow[], nodes: FlowNode[], board?: BoardGroup | null) => {
        if (!workflows.length) return;
        const roles = roleValues(nodes);
        const paths = new Set(workflows.map(workflow => storePathOf(resolveWorkflowFolder(workflow, roles, board) ?? '')));
        for (const path of paths) {
            if (!path) continue; // The store root cannot be deleted.
            const link = dcmsLinkOf(path);
            confirm({
                title: 'Delete the workflow folder?',
                description: `“${link}” and all its files and subfolders will be deleted.`,
                confirmText: 'Delete folder',
                cancelText: 'Keep folder',
                onConfirm: async () => {
                    const entry = await client.getFileMetadata(path);
                    if (!entry) return;
                    if (!entry.isDirectory) throw new Error(`“${link}” is a file.`);
                    try {
                        await client.delete(path);
                    } finally {
                        refreshFileList();
                    }
                },
            });
        }
    }, [client, confirm, refreshFileList]);
};
