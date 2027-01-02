import React, { useState } from 'react';
import { Select } from 'antd';
import { CommitInput, IconButton, Tooltip } from '@kiao-dashboard-core';
import {
    DeleteOutlined, EditOutlined, PushpinFilled, PushpinOutlined,
} from '@ant-design/icons';
import type { HarnessConversation } from 'kiao-worker';
import { ChatOpenTask } from './ChatOpenTask';
import { useRunningChatIds } from './ChatSocket-ctx';
import styles from '../components/SessionPanel.module.css';

/** How a folder reads in a sentence. */
const folderLabel = (folder: string): string => folder || 'the DCMS root';

const conversationHelp = (conversation: HarnessConversation, running: boolean) =>
    <><strong>Conversation</strong>: {conversation.title} · {folderLabel(conversation.folder)} · {conversation.messageCount} messages{running && ' · Turn running'}</>;

/** The runtime knows first for a conversation this tab watches; the record answers for the rest. */
const isRunning = (
    conversation: HarnessConversation,
    runningIds: ReadonlySet<string>,
): boolean => runningIds.has(conversation.id) || conversation.running;

/** Only the lit dot carries a label: an idle conversation is the normal state, and a reader gains. */
const ChatConversationDot: React.FC<{ running: boolean }> = ({ running }) => (
    <span
        className={`chat-conversation-dot${running ? ' chat-conversation-dot--running' : ''}`}
        role={running ? 'img' : undefined}
        aria-label={running ? 'A turn is running' : undefined}
    />
);

const ChatConversationActions: React.FC<{
    conversation: HarnessConversation;
    hasTask: boolean;
    onStartRename: () => void;
    onTogglePin: () => void;
    onRemove: () => void;
}> = ({ conversation, hasTask, onStartRename, onTogglePin, onRemove }) => (
    // The actions never select the conversation they sit beside.
    <span className="chat-conversation-actions" onClick={e => e.stopPropagation()}>
        {hasTask && <ChatOpenTask key={conversation.id} conversationId={conversation.id} />}
        <IconButton label="Rename" tooltip={<strong>Rename conversation</strong>} icon={<EditOutlined />} onClick={onStartRename} />
        <IconButton
            label={conversation.pinned ? 'Unpin' : 'Pin'}
            tooltip={conversation.pinned
                ? <><strong>Unpin</strong>: Return this conversation to the selector.</>
                : <><strong>Pin</strong>: Keep this conversation open in its own column.</>}
            icon={conversation.pinned ? <PushpinFilled /> : <PushpinOutlined />}
            aria-pressed={conversation.pinned}
            onClick={onTogglePin}
        />
        <IconButton label="Remove conversation" tooltip icon={<DeleteOutlined />} aria-haspopup="dialog" onClick={onRemove} />
    </span>
);

/** The box a title is retyped in, in place of whatever was showing it. */
const HarnessConversationRename: React.FC<{
    title: string;
    onRename: (title: string) => void;
    onClose: () => void;
}> = ({ title, onRename, onClose }) => (
    <Tooltip title={<strong>Conversation name</strong>} trigger={['hover', 'focus']}><CommitInput
        className="chat-conversation-rename"
        aria-label="Conversation name"
        value={title}
        autoFocus
        preserveDraft
        onClick={event => event.stopPropagation()}
        onCommit={value => {
            onClose();
            const next = value.trim();
            if (next !== title) onRename(next);
        }}
        onCancel={onClose}
    /></Tooltip>
);

export const ChatConversationRow: React.FC<{
    conversation: HarnessConversation;
    active: boolean;
    header?: boolean;
    hasTask: boolean;
    onSelect: () => void;
    onRename: (title: string) => void;
    onTogglePin: () => void;
    onRemove: () => void;
}> = ({ conversation, active, header, hasTask, onSelect, onRename, onTogglePin, onRemove }) => {
    const running = isRunning(conversation, useRunningChatIds());
    const [renaming, setRenaming] = useState(false);

    const className = 'chat-conversation-row'
        + (active ? ' chat-conversation-row--active' : '')
        + (header ? ' chat-conversation-row--header' : '');

    return (
        <div className={className} onClick={onSelect}>
            <ChatConversationDot running={running} />
            {renaming ? (
                <HarnessConversationRename
                    title={conversation.title}
                    onRename={onRename}
                    onClose={() => setRenaming(false)}
                />
            ) : (
                <Tooltip title={conversationHelp(conversation, running)} trigger={['hover', 'focus']}>
                    <span className="chat-conversation-title" tabIndex={0}>{conversation.title}</span>
                </Tooltip>
            )}
            <ChatConversationActions
                conversation={conversation}
                hasTask={hasTask}
                onStartRename={() => setRenaming(true)}
                onTogglePin={onTogglePin}
                onRemove={onRemove}
            />
        </div>
    );
};

/** The conversations that share a column: the unpinned ones, picked from a select, with the chosen one. */
export const ChatConversationList: React.FC<{
    conversations: HarnessConversation[];
    activeId: string | null;
    loading: boolean;
    hasTask: (id: string) => boolean;
    onSelect: (id: string) => void;
    onRename: (id: string, title: string) => void;
    onTogglePin: (id: string) => void;
    onRemove: (conversation: HarnessConversation) => void;
}> = ({ conversations, activeId, loading, hasTask, onSelect, onRename, onTogglePin, onRemove }) => {
    const runningIds = useRunningChatIds();
    const [renaming, setRenaming] = useState(false);

    const active = conversations.find(conversation => conversation.id === activeId) ?? null;

    const options = conversations.map(conversation => ({
        value: conversation.id,
        title: '',
        'aria-label': conversation.title,
        searchText: `${conversation.title} ${folderLabel(conversation.folder)} ${conversation.messageCount} messages`,
        help: conversationHelp(conversation, isRunning(conversation, runningIds)),
        label: (
            <span className="chat-conversation-option">
                <ChatConversationDot running={isRunning(conversation, runningIds)} />
                <span className="chat-conversation-title">{conversation.title}</span>
            </span>
        ),
    }));

    const runningElsewhere = conversations
        .filter(conversation => conversation.id !== activeId && isRunning(conversation, runningIds))
        .length;

    return (
        <div className={`chat-conversation-list ${styles.switcher}`}>
            {renaming && active ? (
                <HarnessConversationRename
                    key={active.id}
                    title={active.title}
                    onRename={title => onRename(active.id, title)}
                    onClose={() => setRenaming(false)}
                />
            ) : (
                <Tooltip title={active ? conversationHelp(active, isRunning(active, runningIds)) : <strong>Conversation</strong>} trigger={['hover', 'focus']}>
                <Select
                    className={`chat-conversation-select ${styles.select}`}
                    size="small"
                    showSearch={{ optionFilterProp: 'searchText' }}
                    optionRender={({ data }) => <Tooltip title={data.help}><span className="chat-conversation-option">{data.label}</span></Tooltip>}
                    loading={loading && conversations.length === 0}
                    value={active?.id ?? null}
                    options={options}
                    onChange={onSelect}
                    placeholder={loading ? 'Loading…' : conversations.length ? 'Select a conversation' : 'No conversations here.'}
                    notFoundContent="No conversations here."
                    classNames={{ popup: { root: `chat-conversation-popup ${styles.popup}` } }}
                    aria-label="Conversation"
                /></Tooltip>
            )}
            {runningElsewhere > 0 && (
                <Tooltip title={<><strong>Other running conversations</strong>: {runningElsewhere === 1 ? 'One conversation is' : `${runningElsewhere} conversations are`} running in the background.</>} trigger={['hover', 'focus']}>
                    <span className="chat-conversation-running-count" tabIndex={0}>
                        <ChatConversationDot running />
                        {runningElsewhere}
                    </span>
                </Tooltip>
            )}
            {active && <ChatConversationActions
                conversation={active}
                hasTask={hasTask(active.id)}
                onStartRename={() => setRenaming(true)}
                onTogglePin={() => onTogglePin(active.id)}
                onRemove={() => onRemove(active)}
            />}
        </div>
    );
};
