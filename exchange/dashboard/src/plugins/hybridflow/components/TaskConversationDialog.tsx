import { useEffect, useRef } from 'react';
import { useWorkerClient } from '@kiao-dashboard-core';
import type { HarnessConversation } from 'kiao-worker';
import type { FlowNode } from '../boardContent';
import { boardUrl } from '../boardRoute';
import { ChatAgentDialog } from '../conversations/ChatAgentDialog';
import { useShowChat } from '../conversations/ChatShow-ctx';
import { useChatPreflight } from '../conversations/useChatPreflight';
import { useHybridflow } from '../Hybridflow-ctx';
import { useHarnessOptions } from '../useHarnessOptions';

interface Props {
    handle: string;
    node: FlowNode;
    title: string;
    forwardContent: boolean;
    onClose: () => void;
    onCreated?: (conversation: HarnessConversation) => void;
}

export function TaskConversationDialog({ handle, node, title, forwardContent, onClose, onCreated }: Props) {
    const { board, reloadBoard } = useHybridflow();
    const worker = useWorkerClient();
    const { harnesses, loading } = useHarnessOptions();
    const canStart = useChatPreflight();
    const showChat = useShowChat();
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    return <ChatAgentDialog title={title} pendingLabel="Starting conversation…"
        initial={node.settings} initialContainerProfile={node.containerProfile} fixedContainerProfile={!!node.containerProfile}
        allowDraft harnesses={harnesses} harnessesLoading={loading} onCancel={onClose}
        onConfirm={async ({ agent, ...settings }, useDraft, containerProfile) => {
            if (!await canStart(settings.harness, containerProfile)) {
                if (mounted.current) onClose();
                return;
            }
            const initialPrompt = forwardContent
                ? `The description of the initial task (${boardUrl(board?.slug ?? handle, node.id)}) was:\n\n${node.body}`
                : undefined;
            const created = await worker.createHarnessConversation({
                agentId: agent, ...settings, ...(containerProfile && { containerProfile }), useDraft: useDraft || undefined,
                task: { board: handle, flowNodeId: node.id },
            });
            onCreated?.(created);
            await reloadBoard(handle);
            if (mounted.current) {
                onClose();
                showChat(created, initialPrompt);
            }
        }} />;
}
