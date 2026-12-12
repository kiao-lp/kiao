import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Modal, Space } from 'antd';
import { DeleteOutlined, DisconnectOutlined, InboxOutlined, PlusOutlined, UndoOutlined } from '@ant-design/icons';
import { IconButton, useConfirmation, useWorkerClient, message } from '@kiao-dashboard-core';
import type { FlowNode } from '../boardContent';
import { taskConversationIds } from '../boardOps';
import { taskUrl } from '../boardRoute';
import { useHybridflow } from '../Hybridflow-ctx';
import { useHybridflowClient, type FlowNodePatchDto } from '../service';
import { useHarnessOptions } from '../useHarnessOptions';
import { ChatAgentDialog } from '../conversations/ChatAgentDialog';
import { ChatConversationPreview } from '../conversations/ChatConversationPreview';
import { useShowChat } from '../conversations/ChatShow-ctx';
import { useConversationRegistry } from '../conversations/useChatConversations';
import { useChatPreflight } from '../conversations/useChatPreflight';
import { UNLINK_HELP } from './FlowNodeControls';
import styles from '../Hybridflow.module.css';

export function TaskConversations({ handle, node }: { handle: string; node: FlowNode }) {
    const client = useHybridflowClient();
    const { board, reloadBoard } = useHybridflow();
    const worker = useWorkerClient();
    const { registry, remember, patch, remove, listFailed, refresh } = useConversationRegistry();
    const { harnesses, loading } = useHarnessOptions();
    const canStart = useChatPreflight();
    const showChat = useShowChat();
    const confirm = useConfirmation();
    const [choosing, setChoosing] = useState<'New conversation' | 'New with content' | null>(null);
    const [preview, setPreview] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [pendingPrimary, setPendingPrimary] = useState<string | null>(null);
    const ids = taskConversationIds(node);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    const update = async (operation: () => Promise<unknown>) => {
        setBusy(true);
        try {
            await operation();
            await reloadBoard(handle);
        } catch (error) {
            message.error(error instanceof Error ? error.message : String(error));
        } finally {
            setBusy(false);
        }
    };
    const edit = (conversation: NonNullable<FlowNodePatchDto['conversation']>) => {
        if (!client) return;
        if (conversation.action === 'promote') setPendingPrimary(conversation.id);
        if (conversation.action === 'demote') setPendingPrimary('');
        void update(() => client.patchFlowNode(handle, node.id, { conversation })).finally(() => setPendingPrimary(null));
    };

    return <section className={styles.taskConversations} aria-label="Task conversations">
        <table>
            <caption>Conversations</caption>
            <thead><tr><th scope="col">Conversation</th><th scope="col">Primary</th><th scope="col">Actions</th></tr></thead>
            <tbody>
                {!ids.length && <tr><td colSpan={3}>No conversations yet.</td></tr>}
                {ids.map(id => {
                    const conversation = registry.find(item => item.id === id);
                    const title = conversation?.title || id;
                    const archived = conversation?.archived;
                    return <tr key={id}>
                        <td>
                            <button type="button" className={styles.conversationTitle} title={id}
                                onClick={() => archived ? setPreview(id) : showChat(id)}>{title}</button>
                            <small>{[conversation?.agentVersion?.name, archived && 'Archived'].filter(Boolean).join(' · ')}</small>
                        </td>
                        <td><Checkbox checked={(pendingPrimary ?? node.chat) === id} disabled={!client || busy} aria-label={`Primary conversation: ${title}`}
                            onChange={event => edit({ id, action: event.target.checked ? 'promote' : 'demote' })} /></td>
                        <td>
                            <IconButton label={`${archived ? 'Restore' : 'Archive'} ${title}`}
                                icon={archived ? <UndoOutlined /> : <InboxOutlined />} disabled={!conversation || busy}
                                onClick={() => void update(() => patch(id, { archived: !archived }))} />
                            <IconButton label={`Unlink ${title}`} tooltip={UNLINK_HELP} icon={<DisconnectOutlined />}
                                disabled={!client || busy} onClick={() => edit({ id, action: 'unlink' })} />
                            <IconButton label={`Delete ${title}`} icon={<DeleteOutlined />} disabled={!conversation || busy}
                                onClick={() => confirm({
                                    title: `Delete “${title}”?`,
                                    description: 'This deletes its transcript and removes its links to every task.',
                                    confirmText: 'Delete',
                                    onConfirm: () => update(() => remove(id)),
                                })} />
                        </td>
                    </tr>;
                })}
            </tbody>
        </table>
        {listFailed && <div role="alert">Conversation details could not be loaded. <Button type="link" onClick={refresh}>Retry</Button></div>}
        <Space wrap>
            <Button size="small" icon={<PlusOutlined aria-hidden="true" />} onClick={() => setChoosing('New conversation')}>New conversation</Button>
            <Button size="small" onClick={() => setChoosing('New with content')}>New with content</Button>
        </Space>
        {choosing && <ChatAgentDialog title={choosing} initial={node.settings} initialContainerProfile={node.containerProfile} fixedContainerProfile={!!node.containerProfile} allowDraft
            harnesses={harnesses} harnessesLoading={loading} onCancel={() => setChoosing(null)}
            onConfirm={async ({ agent, harness, profileId, model }, useDraft, containerProfile) => {
                if (!await canStart(harness, containerProfile)) {
                    setChoosing(null);
                    return;
                }
                const initialPrompt = choosing === 'New with content'
                    ? `The description of the initial task (${taskUrl(node.id, board?.id ?? handle)}) was:\n\n${node.body}`
                    : undefined;
                const created = await worker.createHarnessConversation({
                    agentId: agent, harness, profileId, model, ...(containerProfile && { containerProfile }), useDraft: useDraft || undefined,
                    task: { board: handle, flowNodeId: node.id },
                });
                remember(created);
                setChoosing(null);
                await reloadBoard(handle);
                if (mounted.current) showChat(created, initialPrompt);
            }} />}
        {preview && <Modal open title={registry.find(item => item.id === preview)?.title || preview}
            footer={null} onCancel={() => setPreview(undefined)} width={820}>
            <ChatConversationPreview conversationId={preview} />
        </Modal>}
    </section>;
}
