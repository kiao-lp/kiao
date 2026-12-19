import { useState } from 'react';
import { Button, Checkbox, Modal, Space } from 'antd';
import { DeleteOutlined, DisconnectOutlined, PlusOutlined, UndoOutlined } from '@ant-design/icons';
import { IconButton, useConfirmation, message } from '@kiao-dashboard-core';
import type { FlowNode } from '../boardContent';
import { taskConversationIds } from '../boardOps';
import { useHybridflow } from '../Hybridflow-ctx';
import { useHybridflowClient, type FlowNodePatchDto } from '../service';
import { ChatConversationPreview } from '../conversations/ChatConversationPreview';
import { useShowChat } from '../conversations/ChatShow-ctx';
import { useConversationRegistry } from '../conversations/useChatConversations';
import { conversationRemovalDescription, removalActions } from '../removalActions';
import { UNLINK_HELP } from './FlowNodeControls';
import { TaskConversationDialog } from './TaskConversationDialog';
import styles from '../Hybridflow.module.css';

export function TaskConversations({ handle, node }: { handle: string; node: FlowNode }) {
    const client = useHybridflowClient();
    const { reloadBoard } = useHybridflow();
    const { registry, remember, patch, remove, listFailed, refresh } = useConversationRegistry();
    const showChat = useShowChat();
    const confirm = useConfirmation();
    const [choosing, setChoosing] = useState<'Forward content' | 'Conversation' | null>(null);
    const [preview, setPreview] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [pendingPrimary, setPendingPrimary] = useState<string | null>(null);
    const ids = taskConversationIds(node);
    const report = (error: unknown) => message.error(error instanceof Error ? error.message : String(error));

    const update = async (operation: () => Promise<unknown>) => {
        setBusy(true);
        try {
            await operation();
            await reloadBoard(handle);
        } finally {
            setBusy(false);
        }
    };
    const edit = (conversation: NonNullable<FlowNodePatchDto['conversation']>) => {
        if (!client) return;
        if (conversation.action === 'promote') setPendingPrimary(conversation.id);
        if (conversation.action === 'demote') setPendingPrimary('');
        void update(() => client.patchFlowNode(handle, node.id, { conversation }))
            .catch(report).finally(() => setPendingPrimary(null));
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
                            {archived && <IconButton label={`Restore ${title}`} tooltip={<strong>Restore conversation</strong>}
                                icon={<UndoOutlined />} disabled={busy}
                                onClick={() => void update(() => patch(id, { archived: false })).catch(report)} />}
                            <IconButton label={`Unlink ${title}`} tooltip={UNLINK_HELP} icon={<DisconnectOutlined />}
                                disabled={!client || busy} onClick={() => edit({ id, action: 'unlink' })} />
                            <IconButton label={`Remove ${title}`} tooltip={<strong>Remove conversation</strong>}
                                icon={<DeleteOutlined />} aria-haspopup="dialog" disabled={!conversation || busy}
                                onClick={() => confirm({
                                    title: `Remove “${title}”?`,
                                    description: conversationRemovalDescription,
                                    ...removalActions({
                                        archive: archived ? undefined : () => update(() => patch(id, { archived: true })),
                                        remove: () => update(() => remove(id)),
                                    }),
                                })} />
                        </td>
                    </tr>;
                })}
            </tbody>
        </table>
        {listFailed && <div role="alert">Conversation details could not be loaded. <Button type="link" onClick={refresh}>Retry</Button></div>}
        <Space wrap>
            <Button size="small" icon={<PlusOutlined aria-hidden="true" />} onClick={() => setChoosing('Forward content')}>Forward content</Button>
            <Button size="small" icon={<PlusOutlined aria-hidden="true" />} onClick={() => setChoosing('Conversation')}>Conversation</Button>
        </Space>
        {choosing && <TaskConversationDialog handle={handle} node={node} title={choosing}
            forwardContent={choosing === 'Forward content'} onClose={() => setChoosing(null)} onCreated={remember} />}
        {preview && <Modal open title={registry.find(item => item.id === preview)?.title || preview}
            footer={null} onCancel={() => setPreview(undefined)} width={820}>
            <ChatConversationPreview conversationId={preview} />
        </Modal>}
    </section>;
}
