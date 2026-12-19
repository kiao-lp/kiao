import React, { useId, useState } from 'react';
import { Alert, Checkbox, Modal } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import type { HarnessConversation } from 'kiao-worker';
import { AsyncList, ConfirmationDialog, IconButton, Tooltip } from '@kiao-dashboard-core';
import { conversationRemovalDescription, removalActions } from '../removalActions';
import { ChatConversationPreview } from './ChatConversationPreview';

interface ChatConversationManagerProps {
    open: boolean;
    initialConversationId: string | null;
    conversations: HarnessConversation[];
    filterControl: React.ReactNode;
    loading: boolean;
    error: string | false;
    onRetry: () => void;
    onClose: () => void;
    onArchive: (id: string) => Promise<unknown>;
    onDelete: (id: string) => Promise<void>;
}

const actions = {
    archive: 'archived',
    delete: 'deleted',
};

type Action = keyof typeof actions;
type Outcome = { type: 'success' | 'error'; title: string };

const conversationCount = (count: number) => `${count} ${count === 1 ? 'conversation' : 'conversations'}`;
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const centerConversationRow = (row: HTMLLIElement | null) => {
    if (!row) return;
    // The dialog portal attaches to the document after React sets the row ref.
    requestAnimationFrame(() => {
        const list = row.parentElement;
        if (row.isConnected && list) list.scrollTop = row.offsetTop + (row.offsetHeight - list.clientHeight) / 2;
    });
};

export const ChatConversationManager: React.FC<ChatConversationManagerProps> = ({
    open, initialConversationId, conversations, filterControl, loading, error, onRetry, onClose, onArchive, onDelete,
}) => {
    const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
    const [chosenPreviewId, setChosenPreviewId] = useState<string | null>(null);
    const [batch, setBatch] = useState<string[] | null>(null);
    const [outcome, setOutcome] = useState<Outcome | null>(null);
    const labelPrefix = useId();

    const previewId = chosenPreviewId ?? initialConversationId;
    const hasPreview = previewId !== null && conversations.some(conversation => conversation.id === previewId);
    const selected = conversations.filter(conversation => selectedIds.has(conversation.id));
    if (!loading && !error && selected.length < selectedIds.size) {
        setSelectedIds(new Set(selected.map(conversation => conversation.id)));
    }
    const targets = batch ? selected.filter(conversation => batch.includes(conversation.id)) : [];
    const archivable = targets.filter(conversation => !conversation.archived);
    const unavailable = loading || !!error || !!batch;
    const batchUnavailable = loading || !!error;

    const toggle = (id: string, checked: boolean) => {
        setSelectedIds(previous => {
            const next = new Set(previous);
            if (checked) next.add(id);
            else next.delete(id);
            return next;
        });
    };

    const confirm = () => {
        setOutcome(null);
        setBatch(selected.map(target => target.id));
    };

    const apply = async (action: Action) => {
        const ids = (action === 'archive' ? archivable : targets).map(entry => entry.id);
        const change = action === 'archive' ? onArchive : onDelete;
        const failed = new Set<string>();
        for (const id of ids) {
            try {
                await change(id);
            } catch {
                failed.add(id);
            }
        }
        const completed = ids.length - failed.size;
        const past = actions[action];
        const title = [
            completed > 0 && `${conversationCount(completed)} ${past}.`,
            failed.size > 0 && `${conversationCount(failed.size)} could not be ${past}.`,
        ].filter(Boolean).join(' ');
        setSelectedIds(failed);
        setOutcome({ type: failed.size ? 'error' : 'success', title });
        setBatch(null);
    };

    return (
        <Modal
            open={open}
            centered
            width={1040}
            title={<div className="chat-manager-caption" role="group" aria-labelledby={labelPrefix}>
                <span id={labelPrefix}>Manage conversations</span>
                {filterControl}
                <IconButton label="Remove selected conversations" tooltip icon={<DeleteOutlined />} aria-haspopup="dialog"
                    disabled={unavailable || selected.length === 0} onClick={confirm} />
            </div>}
            destroyOnHidden
            mask={{ closable: false }}
            keyboard={!batch}
            closable={!batch}
            onCancel={onClose}
            afterClose={() => {
                setSelectedIds(new Set());
                setChosenPreviewId(null);
                setOutcome(null);
            }}
            classNames={{
                container: 'chat-conversation-manager-container',
                body: 'chat-conversation-manager-body',
            }}
            footer={null}
        >
            <div className="chat-conversation-manager-panes">
                <AsyncList loading={loading} loadingLabel="Loading conversations"
                    error={error} onRetry={onRetry}
                    empty={!conversations.length && 'No conversations.'}>
                    <ul className="chat-conversation-manager-list" aria-label="Conversations" tabIndex={0}>
                        {open && conversations.map(conversation => {
                            const updated = Date.parse(conversation.updatedAt);
                            const labelId = `${labelPrefix}-${conversation.id}`;
                            const center = chosenPreviewId === null && conversation.id === initialConversationId;
                            return (
                                <li key={conversation.id} ref={center ? centerConversationRow : undefined}>
                                    <Tooltip title={<><strong>Select conversation</strong>: Include this conversation in a batch action.</>} trigger={['hover', 'focus']}>
                                        <Checkbox
                                            className="chat-conversation-manager-checkbox"
                                            aria-labelledby={labelId}
                                            checked={selectedIds.has(conversation.id)}
                                            disabled={!!batch}
                                            onChange={event => toggle(conversation.id, event.target.checked)}
                                        />
                                    </Tooltip>
                                    <button
                                        type="button"
                                        className="chat-conversation-manager-option"
                                        id={labelId}
                                        aria-pressed={conversation.id === previewId}
                                        onClick={() => setChosenPreviewId(conversation.id)}
                                    >
                                        {conversation.title}
                                        <span className="chat-conversation-manager-detail">
                                            {conversation.folder || 'DCMS root'}
                                            {Number.isFinite(updated) && <> · <time dateTime={conversation.updatedAt}>{dateTime.format(updated)}</time></>}
                                            {conversation.archived && ' · Archived'}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </AsyncList>
                <section key={previewId} className="chat-conversation-manager-preview" aria-label="Conversation preview" tabIndex={0}>
                    {open && !loading && !error && (hasPreview
                        ? <ChatConversationPreview conversationId={previewId} />
                        : <AsyncList empty="Select a conversation to preview." />)}
                </section>
            </div>
            {outcome && <Alert type={outcome.type} title={outcome.title} showIcon />}
            <ConfirmationDialog
                open={!!batch}
                title={batch ? `Remove ${conversationCount(batch.length)}?` : ''}
                description={conversationRemovalDescription}
                onCancel={() => setBatch(null)}
                {...removalActions({
                    archive: !batchUnavailable && archivable.length ? () => apply('archive') : undefined,
                    remove: !batchUnavailable && targets.length ? () => apply('delete') : undefined,
                })}
            />
        </Modal>
    );
};
