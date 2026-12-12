import React, { useId, useState } from 'react';
import { Alert, Checkbox, Modal } from 'antd';
import { DeleteOutlined, InboxOutlined } from '@ant-design/icons';
import type { HarnessConversation } from 'kiao-worker';
import { AsyncList, ConfirmationDialog, IconButton, Tooltip } from '@kiao-dashboard-core';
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
    archive: {
        label: 'Archive',
        past: 'archived',
        description: 'Archived conversations leave the switcher and remain available in this list.',
    },
    delete: {
        label: 'Delete',
        past: 'deleted',
        description: 'This also permanently deletes the conversation history.',
    },
};

type Action = keyof typeof actions;
type Batch = { action: Action; ids: string[] };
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
    const [batch, setBatch] = useState<Batch | null>(null);
    const [outcome, setOutcome] = useState<Outcome | null>(null);
    const labelPrefix = useId();

    const previewId = chosenPreviewId ?? initialConversationId;
    const hasPreview = previewId !== null && conversations.some(conversation => conversation.id === previewId);
    const selected = conversations.filter(conversation => selectedIds.has(conversation.id));
    if (!loading && !error && selected.length < selectedIds.size) {
        setSelectedIds(new Set(selected.map(conversation => conversation.id)));
    }
    const archivable = selected.filter(conversation => !conversation.archived);
    const confirmation = batch && actions[batch.action];
    const unavailable = loading || !!error || !!batch;

    const toggle = (id: string, checked: boolean) => {
        setSelectedIds(previous => {
            const next = new Set(previous);
            if (checked) next.add(id);
            else next.delete(id);
            return next;
        });
    };

    const confirm = (action: Action, targets: HarnessConversation[]) => {
        setOutcome(null);
        setBatch({ action, ids: targets.map(target => target.id) });
    };

    const apply = async () => {
        if (!batch) return;
        const visibleIds = new Set((batch.action === 'archive' ? archivable : selected).map(entry => entry.id));
        const ids = batch.ids.filter(id => visibleIds.has(id));
        if (loading || error || !ids.length) {
            setBatch(null);
            return;
        }
        const change = batch.action === 'archive' ? onArchive : onDelete;
        const failed = new Set<string>();
        for (const id of ids) {
            try {
                await change(id);
            } catch {
                failed.add(id);
            }
        }
        const completed = ids.length - failed.size;
        const past = actions[batch.action].past;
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
                <IconButton label="Archive" tooltip={<strong>Archive selected conversations</strong>} icon={<InboxOutlined />}
                    disabled={unavailable || archivable.length === 0} onClick={() => confirm('archive', archivable)} />
                <IconButton label="Delete" tooltip={<strong>Delete selected conversations</strong>} icon={<DeleteOutlined />}
                    danger disabled={unavailable || selected.length === 0} onClick={() => confirm('delete', selected)} />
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
                title={confirmation ? `${confirmation.label} ${conversationCount(batch.ids.length)}?` : ''}
                description={confirmation?.description}
                confirmText={confirmation?.label}
                danger={batch?.action === 'delete'}
                onCancel={() => setBatch(null)}
                onConfirm={apply}
            />
        </Modal>
    );
};
