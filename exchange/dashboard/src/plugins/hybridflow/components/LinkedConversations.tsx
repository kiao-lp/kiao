import { useState } from 'react';
import { Button, Checkbox, Modal, Space } from 'antd';
import { DeleteOutlined, DisconnectOutlined, PlusOutlined, UndoOutlined } from '@ant-design/icons';
import { IconButton, Tooltip, useConfirmation, message } from '@kiao-dashboard-core';
import type { FlowNode } from '../boardContent';
import { conversationIds } from '../boardOps';
import { useHybridflow } from '../Hybridflow-ctx';
import { useHybridflowClient, type BoardSummary, type ConversationEdit } from '../service';
import { ChatConversationPreview } from '../conversations/ChatConversationPreview';
import { useShowChat } from '../conversations/ChatShow-ctx';
import { useConversationRegistry } from '../conversations/useChatConversations';
import { conversationRemovalDescription, removalActions } from '../removalActions';
import { UNLINK_HELP } from './FlowNodeControls';
import { BoardConversationStart } from './BoardConversationControls';
import { TaskConversationDialog } from './TaskConversationDialog';
import styles from '../Hybridflow.module.css';

type Props = { handle: string } & (
    | { node: FlowNode; board?: never }
    | { board: BoardSummary; node?: never }
);

export function LinkedConversations({ handle, node, board }: Props) {
    const client = useHybridflowClient();
    const { reloadBoard } = useHybridflow();
    const { registry, remember, patch, remove, listFailed, refresh } = useConversationRegistry();
    const showChat = useShowChat();
    const confirm = useConfirmation();
    const [choosing, setChoosing] = useState<'Forward content' | 'Conversation' | null>(null);
    const [preview, setPreview] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [pendingPrimary, setPendingPrimary] = useState<string | null>(null);
    const owner = node ?? board;
    const ids = conversationIds(owner);
    const unlinkHelp = node ? UNLINK_HELP : 'Remove the link between this board and the conversation.';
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
    const edit = (conversation: ConversationEdit) => {
        if (!client) return;
        if (conversation.action === 'promote') setPendingPrimary(conversation.id);
        if (conversation.action === 'demote') setPendingPrimary('');
        void update(() => node
            ? client.patchFlowNode(handle, node.id, { conversation })
            : client.patchBoard(handle, { conversation }))
            .catch(report).finally(() => setPendingPrimary(null));
    };

    return <section className={styles.linkedConversations} aria-label={node ? 'Task conversations' : 'Board conversations'}>
        <table className="kiao-zebra-rows">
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
                            <button type="button" className={styles.conversationTitle}
                                onClick={() => archived ? setPreview(id) : showChat(id)}>{title}</button>
                            <small>{[conversation?.agentVersion?.name, archived && 'Archived'].filter(Boolean).join(' · ')}</small>
                        </td>
                        <td><Tooltip title={<strong>Primary conversation</strong>} trigger={['hover', 'focus']}>
                            <Checkbox checked={(pendingPrimary ?? owner.chat) === id} disabled={!client || busy} aria-label={`Primary conversation: ${title}`}
                                onChange={event => edit({ id, action: event.target.checked ? 'promote' : 'demote' })} />
                        </Tooltip></td>
                        <td>
                            {archived && <IconButton label={`Restore ${title}`} tooltip={<strong>Restore conversation</strong>}
                                icon={<UndoOutlined />} disabled={busy}
                                onClick={() => void update(() => patch(id, { archived: false })).catch(report)} />}
                            <IconButton label={`Unlink ${title}`} tooltip={<><strong>Unlink conversation</strong>: {unlinkHelp}</>} icon={<DisconnectOutlined />}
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
        {board ? <BoardConversationStart board={board} chooseAgent onCreated={remember} /> : <Space wrap>
            <Button size="small" icon={<PlusOutlined aria-hidden="true" />} onClick={() => setChoosing('Forward content')}>Forward content</Button>
            <Button size="small" icon={<PlusOutlined aria-hidden="true" />} onClick={() => setChoosing('Conversation')}>Conversation</Button>
        </Space>}
        {choosing && node && <TaskConversationDialog handle={handle} node={node} title={choosing}
            forwardContent={choosing === 'Forward content'} onClose={() => setChoosing(null)} onCreated={remember} />}
        {preview && <Modal open title={registry.find(item => item.id === preview)?.title || preview}
            footer={null} onCancel={() => setPreview(undefined)} width={820}>
            <ChatConversationPreview conversationId={preview} />
        </Modal>}
    </section>;
}
