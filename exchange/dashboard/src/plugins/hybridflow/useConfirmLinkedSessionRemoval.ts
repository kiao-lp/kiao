import { useCallback } from 'react';
import { WorkerError } from 'kiao-worker';
import { message, useConfirmation, useWorkerClient } from '@kiao-dashboard-core';
import type { BoardSummary } from './service';
import type { BoardContent } from './boardContent';
import { type FlowNodeAt, flowNodesOnChat, conversationIds } from './boardOps';
import { conversationRemovalDescription, removalActions, terminalRemovalDescription } from './removalActions';

const changeSessions = async (ids: string[], change: (id: string) => Promise<unknown>) => {
    const results = await Promise.allSettled(ids.map(async id => {
        try {
            await change(id);
        } catch (error) {
            if (!(error instanceof WorkerError && error.response.status === 404)) throw error;
        }
    }));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
};

export const useConfirmLinkedSessionRemoval = () => {
    const client = useWorkerClient();
    const confirm = useConfirmation();

    return useCallback(async (content: BoardContent, nodes: FlowNodeAt[], action: 'archive' | 'delete', board: BoardSummary | null) => {
        const leaving = new Set(nodes.map(({ flowNode }) => flowNode.id));
        const referenced = new Set(nodes.flatMap(({ flowNode }) => conversationIds(flowNode)));
        if (board) for (const id of conversationIds(board)) referenced.delete(id);
        const chats = [...referenced].filter(chat => flowNodesOnChat(content, chat)
            .every(node => leaving.has(node.id) || (action === 'archive' && node.archived)));
        if (chats.length) {
            const target = chats.length === 1 ? 'the linked conversation' : `${chats.length} linked conversations`;
            const remaining = action === 'archive' ? 'live' : 'remaining';
            confirm({
                title: `Remove ${target} too?`,
                description: `No ${remaining} node on this board uses ${target}. ${conversationRemovalDescription}`,
                ...removalActions({
                    archive: () => changeSessions(chats, id => client.patchHarnessConversation(id, { archived: true })),
                    remove: () => changeSessions(chats, id => client.deleteHarnessConversation(id)),
                }),
            });
        }

        if (action !== 'delete' || !board) return;
        const scripts = new Set(nodes.filter(({ flowNode }) => flowNode.type === 'system-script').map(({ flowNode }) => flowNode.id));
        if (!scripts.size) return;
        const sessions = await client.listScriptTerminals().catch(() => {
            message.error('Could not load the linked terminals. Open the Terminal panel to manage them.');
            return [];
        });
        const linked = sessions.filter(session => session.boardId === board.id && scripts.has(session.flowNodeId));
        if (!linked.length) return;
        const active = linked.filter(session => !session.archived).map(session => session.id);
        const running = linked.some(session => session.result === 'running');
        const target = linked.length === 1 ? 'the linked terminal' : `${linked.length} linked terminals`;
        confirm({
            title: `Remove ${target} too?`,
            description: terminalRemovalDescription + (running ? ' Wait for the scripts to finish before deleting the terminals.' : ''),
            ...removalActions({
                archive: active.length ? () => changeSessions(active, id => client.editScriptTerminal(id, { archived: true })) : undefined,
                remove: running ? undefined : () => changeSessions(linked.map(session => session.id), id => client.deleteScriptTerminal(id)),
            }),
        });
    }, [client, confirm]);
};
