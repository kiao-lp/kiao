import { useEffect, useRef, useState } from 'react';
import { Button, Modal } from 'antd';
import { InteractionOutlined, MessageOutlined, PlusOutlined, StopOutlined } from '@ant-design/icons';
import type { HarnessConversation } from 'kiao-worker';
import { IconButton, message, useDashboardConfig, useFileBrowsingPersistenceContext, useWorkerClient } from '@kiao-dashboard-core';
import type { AgentChoice } from '../agentic-resources/components/AgentMatrixDialog';
import { conversationIds } from '../boardOps';
import { boardConversationLink } from '../conversations/boardConversationLink';
import { ChatAgentDialog } from '../conversations/ChatAgentDialog';
import { ChatConversationPreview } from '../conversations/ChatConversationPreview';
import { useShowChat } from '../conversations/ChatShow-ctx';
import { useConversationRegistry } from '../conversations/useChatConversations';
import { useChatPreflight } from '../conversations/useChatPreflight';
import { useHybridflow } from '../Hybridflow-ctx';
import type { BoardSummary } from '../service';
import { useHarnessOptions } from '../useHarnessOptions';
import { useBoardControls } from '../BoardControls-ctx';
import { ConversationMenu } from './ConversationMenu';

export function BoardConversationStart({ board, chooseAgent, onCreated }: {
    board: BoardSummary;
    chooseAgent?: boolean;
    onCreated?: (conversation: HarnessConversation) => void;
}) {
    const worker = useWorkerClient();
    const { currentPath } = useFileBrowsingPersistenceContext();
    const { reloadBoard } = useHybridflow();
    const { harnesses, loading } = useHarnessOptions();
    const canStart = useChatPreflight();
    const showChat = useShowChat();
    const [choosing, setChoosing] = useState(false);
    const [busy, setBusy] = useState(false);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    const start = async ({ agent, harness, profileId, model, effort }: AgentChoice, useDraft = false, containerProfile = '') => {
        setBusy(true);
        try {
            if (!await canStart(harness, containerProfile)) {
                setChoosing(false);
                return;
            }
            const created = await worker.createHarnessConversation({
                agentId: agent, harness, profileId, model, effort, folder: currentPath,
                ...boardConversationLink(board.id, board.aiDefaults),
                useDraft: useDraft || undefined, containerProfile: containerProfile || undefined,
            });
            onCreated?.(created);
            await reloadBoard(board.id);
            if (mounted.current) {
                setChoosing(false);
                showChat(created);
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : String(error));
        } finally {
            setBusy(false);
        }
    };

    const { agent, harness } = board.aiDefaults ?? {};
    const ready = agent && harness;
    return <>
        {chooseAgent
            ? <Button size="small" aria-haspopup="dialog" icon={<PlusOutlined aria-hidden />} onClick={() => setChoosing(true)}>Conversation</Button>
            : <IconButton label="New board conversation" icon={<PlusOutlined />} loading={busy} disabled={busy}
                aria-haspopup={ready ? undefined : 'dialog'}
                tooltip={<><strong>New board conversation</strong>: {ready
                    ? 'Start with this board’s default agent and permissions.'
                    : 'Choose an agent to start a conversation on this board.'}</>}
                onClick={() => {
                    if (agent && harness) void start({ ...board.aiDefaults, agent, harness });
                    else setChoosing(true);
                }} />}
        {choosing && <ChatAgentDialog title="New board conversation" pendingLabel="Starting conversation…" initial={board.aiDefaults}
            allowDraft harnesses={harnesses} harnessesLoading={loading} onCancel={() => setChoosing(false)}
            onConfirm={start} />}
    </>;
}

export function BoardConversationControls({ board }: { board: BoardSummary }) {
    const { chatEnabled } = useDashboardConfig();
    const { interactive, setInteractive } = useHybridflow();
    const { openInteractiveDialog } = useBoardControls();
    const ids = conversationIds(board);
    const { registry, remember } = useConversationRegistry(chatEnabled && ids.length > 0);
    const [preview, setPreview] = useState<HarnessConversation>();
    const showChat = useShowChat();
    if (!chatEnabled) return null;
    const conversations = ids.map(id => {
        const chat = registry.find(entry => entry.id === id);
        return {
            id, title: chat?.title || id, archived: chat?.archived,
            open: () => chat?.archived ? setPreview(chat) : showChat(chat ?? id),
        };
    });
    const [first] = conversations;
    return <>
        {conversations.length > 1
            ? <ConversationMenu label="Board conversations" conversations={conversations} />
            : <IconButton label="Open board conversation" icon={<MessageOutlined />} disabled={!first}
                tooltip={<><strong>Open board conversation</strong>: {first?.title ?? 'No conversations yet.'}</>}
                onClick={first?.open} />}
        <BoardConversationStart board={board} onCreated={remember} />
        {interactive
            ? <IconButton label="Stop interactive mode" icon={<StopOutlined />} danger
                tooltip={<><strong>Stop interactive mode</strong>: Stop sending changes. The current turn continues.</>}
                onClick={() => setInteractive(null)} />
            : <IconButton label="Start interactive mode" icon={<InteractionOutlined />} aria-haspopup="dialog"
                tooltip={<><strong>Start interactive mode</strong>: Send this board and your changes to its <strong>primary conversation</strong>.</>}
                onClick={openInteractiveDialog} />}
        {preview && <Modal open title={preview.title || preview.id} footer={null} onCancel={() => setPreview(undefined)} width={820}>
            <ChatConversationPreview conversationId={preview.id} />
        </Modal>}
    </>;
}
