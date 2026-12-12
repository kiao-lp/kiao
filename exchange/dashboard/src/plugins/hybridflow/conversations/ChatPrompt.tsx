
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PlusOutlined, SettingOutlined } from '@ant-design/icons';
import type { HarnessConversation } from 'kiao-worker';
import { AsyncList, IconButton, useFileBrowsingPersistenceContext, message } from '@kiao-dashboard-core';
import { SessionBoardFilter, SessionPanelHeader } from '../components/SessionPanelHeader';
import { useChatSocketContext } from './ChatSocket-ctx';
import { useChatShow } from './ChatShow-ctx';
import { useUpdateChatDraft } from './ChatDrafts-ctx';
import { useChatConversations } from './useChatConversations';
import { useConversationBoardFilter } from './useConversationBoardFilter';
import { useHarnessOptions } from '../useHarnessOptions';
import { useChatAuth } from './useChatAuth';
import { useChatPreflight } from './useChatPreflight';

import {
    ChatConversationList, ChatConversationRow,
} from './ChatConversationList';
import { ChatConversationManager } from './ChatConversationManager';
import { ChatConversationPane } from './ChatConversationPane';
import { ChatAgentDialog } from './ChatAgentDialog';
import { ChatLoginPanel } from '@kiao-dashboard-core';
import './ChatPrompt.css';

type AgentRequest =
    | { kind: 'create'; folder: string; board: string | null; title?: string; afterCreate?: (conversation: HarnessConversation) => void }
    | { kind: 'fork'; source: HarnessConversation; messageId?: string; text?: string };

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const ChatPromptContent: React.FC = () => {
    const { currentPath } = useFileBrowsingPersistenceContext();
    const { socketState, onPromptDropped } = useChatSocketContext();
    const filter = useConversationBoardFilter();
    const { matches, setEnabled: setFilterEnabled } = filter;

    const {
        conversations, allConversations, activeId, setActiveId, loading: listLoading, listFailed,
        create, show, fork, patch, remove, refresh,
    } = useChatConversations(matches);
    const [manager, setManager] = useState<{ initialConversationId: string | null } | null>(null);
    const updateDraft = useUpdateChatDraft();
    const [responseTokenLimits, setResponseTokenLimits] = useState(() => new Map<string | null, string>());
    const changeResponseTokenLimit = useCallback((id: string | null, limit: string | undefined) => {
        setResponseTokenLimits(previous => {
            const next = new Map(previous);
            if (limit) next.set(id, limit);
            else next.delete(id);
            return next;
        });
    }, []);
    const { harnesses, loading: harnessesLoading, optionsFor } = useHarnessOptions();
    const claudeEnabled = harnesses.some(entry => entry.value === 'claude');
    const auth = useChatAuth(claudeEnabled);
    const canStart = useChatPreflight();

    const pinned = useMemo(
        () => conversations
            .filter(entry => entry.pinned)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
        [conversations],
    );
    const unpinned = useMemo(() => conversations.filter(entry => !entry.pinned), [conversations]);
    const pinnedIds = useMemo(() => new Set(pinned.map(entry => entry.id)), [pinned]);

    // keep this one current in every tab, while the transcript is only re-read at a turn boundary.
    const activeConversation = useMemo(
        () => unpinned.find(entry => entry.id === activeId) ?? null,
        [unpinned, activeId],
    );
    const visibleActiveId = activeConversation?.id ?? null;

    // mounted only when the toolbar is switched to this tab, which is what playing does.
    const { toShow, shown } = useChatShow();
    useEffect(() => {
        if (!toShow || filter.loading) return;
        const { conversation, initialPrompt } = toShow;
        if (!matches(conversation.id)) setFilterEnabled(false);
        if (initialPrompt !== undefined) updateDraft(conversation.id, initialPrompt);
        show(conversation);
        shown();
    }, [toShow, show, shown, filter.loading, matches, setFilterEnabled, updateDraft]);

    // A pinned conversation has a column of its own, so the main column must not be showing it too.
    useEffect(() => {
        if (activeId && pinnedIds.has(activeId)) setActiveId(null);
    }, [activeId, pinnedIds, setActiveId]);

    // page that has only just mounted has not lost a service it never reached.
    const [socketWasLive, setSocketWasLive] = useState(false);
    useEffect(() => {
        if (socketState !== 'closed') setSocketWasLive(true);
    }, [socketState]);

    const report = (what: string) => (e: unknown) => { message.error(`${what}: ${errorText(e)}`); };

    const mainPromptRef = useRef<HTMLTextAreaElement>(null);
    const [agentRequest, setAgentRequest] = useState<AgentRequest | null>(null);
    const boardForNewConversation = filter.enabled ? filter.boardHandle : null;
    const requestAgent = useCallback((title?: string, afterCreate?: (conversation: HarnessConversation) => void) => {
        setAgentRequest({ kind: 'create', folder: currentPath, board: boardForNewConversation, title, afterCreate });
    }, [currentPath, boardForNewConversation]);
    const forkConversation = useCallback((source: HarnessConversation, messageId?: string, text?: string) => {
        setAgentRequest({ kind: 'fork', source, messageId, text });
    }, []);

    const togglePin = (id: string, pinnedNow: boolean) => {
        patch(id, { pinned: !pinnedNow })
            .then(() => { if (pinnedNow) setActiveId(id); })
            .catch(report(pinnedNow ? 'Could not unpin the conversation' : 'Could not pin the conversation'));
    };

    const [restoredAttachments, setRestoredAttachments] = useState<{ conversationId: string; ids: string[] } | null>(null);
    useEffect(() => onPromptDropped((conversationId, text, attachments) => {
        updateDraft(conversationId, current => current ? `${text}\n\n${current}` : text);
        setRestoredAttachments({ conversationId, ids: attachments });
        if (matches(conversationId) && !pinnedIds.has(conversationId)) setActiveId(conversationId);
        message.error('The harness service could not be reached; your message was not sent.');
    }), [onPromptDropped, matches, pinnedIds, setActiveId, updateDraft]);

    const paneProps = {
        currentPath,
        harnesses,
        optionsFor,
        restoredAttachments,
        canStart,
        onFork: forkConversation,
        changeResponseTokenLimit,
    };
    const filterControl = (
        <SessionBoardFilter label="Filter conversations by board" checked={filter.enabled} onChange={setFilterEnabled}
            tooltip={filter.boardHandle ? 'Show only conversations linked to this board’s tasks'
                : 'Show only conversations without a board task'} />
    );
    const filterError = filter.error && 'Could not load the conversations linked to board tasks.';
    const loading = listLoading || filter.loading;

    return (
        <div className="chat-prompt">
            <ChatConversationManager
                open={manager !== null}
                initialConversationId={manager?.initialConversationId ?? null}
                conversations={allConversations}
                filterControl={filterControl}
                loading={loading}
                error={filterError || (listFailed && 'The conversations could not be loaded.')}
                onRetry={filterError ? filter.retry : refresh}
                onClose={() => setManager(null)}
                onArchive={id => patch(id, { archived: true })}
                onDelete={remove}
            />
            {agentRequest && (
                <ChatAgentDialog
                    title={agentRequest.kind === 'create' ? 'New conversation' : 'Fork with an agent'}
                    confirmLabel={agentRequest.kind === 'fork' ? 'Fork conversation' : undefined}
                    pendingLabel={agentRequest.kind === 'fork' ? 'Forking conversation…' : 'Starting conversation…'}
                    initialContainerProfile={agentRequest.kind === 'fork' ? agentRequest.source.containerProfile : undefined}
                    initial={agentRequest.kind === 'fork' ? {
                        agent: agentRequest.source.agentVersion?.agentId,
                        harness: agentRequest.source.harness,
                        profileId: agentRequest.source.profileId,
                        model: agentRequest.source.model,
                    } : undefined}
                    allowDraft={agentRequest.kind === 'create'}
                    harnesses={harnesses}
                    harnessesLoading={harnessesLoading}
                    onCancel={() => setAgentRequest(null)}
                    onConfirm={async ({ agent, harness, profileId, model }, useDraft, containerProfile) => {
                        if (agentRequest.kind === 'create') {
                            if (!await canStart(harness, containerProfile)) {
                                setAgentRequest(null);
                                return;
                            }
                            const created = await create({
                                folder: agentRequest.folder,
                                agentId: agent,
                                harness, profileId, model, ...(containerProfile && { containerProfile }),
                                useDraft: useDraft || undefined,
                                ...(agentRequest.board && { board: agentRequest.board, title: agentRequest.title }),
                            });
                            agentRequest.afterCreate?.(created);
                            if (agentRequest.board) await filter.reloadBoard(agentRequest.board);
                        } else {
                            const forked = await fork(agentRequest.source.id, { agentId: agent, harness, profileId, model, ...(containerProfile || agentRequest.source.containerProfile ? { containerProfile } : {}), fromMessageId: agentRequest.messageId });
                            if (agentRequest.text !== undefined) {
                                updateDraft(forked.id, agentRequest.text);
                            }
                            if (filter.enabled && filter.boardHandle) setFilterEnabled(false);
                        }
                        setAgentRequest(null);
                        setTimeout(() => mainPromptRef.current?.focus(), 50);
                    }}
                />
            )}

            {/* Server-side sign-in — renders only while the host's CLI is signed out ── */}
            {claudeEnabled && <ChatLoginPanel status={auth.status} onSignedIn={auth.refresh} />}

            {/* A bundle that cannot route this service's frames routes none of them, so say so where the user is looking rather than. */}
            {socketState === 'outdated' && (
                <div className="chat-socket-banner">
                    This Dashboard is older than the harness service. Reload the page to reconnect.
                </div>
            )}

            {/* A socket that dropped is retried, and a prompt sent meanwhile is held for the next one — but only for a few seconds. */}
            {socketState === 'closed' && socketWasLive && (
                <div className="chat-socket-banner chat-socket-banner--retrying">
                    Reconnecting to the harness service…
                </div>
            )}

            {!harnessesLoading && harnesses.length === 0 && (
                <div className="chat-socket-banner">
                    No harness is enabled and available. Enable or install one in Configuration.
                </div>
            )}


            <SessionPanelHeader title="Conversations">
                {filterControl}
                <IconButton label="New conversation" icon={<PlusOutlined />} onClick={() => requestAgent()}
                    tooltip={boardForNewConversation ? <><strong>New conversation</strong>: Link the conversation to this board.</> : true} />
                <IconButton label="Manage conversations" tooltip icon={<SettingOutlined />} aria-haspopup="dialog"
                    onClick={() => setManager({ initialConversationId: visibleActiveId })} />
            </SessionPanelHeader>
            {filterError && <AsyncList error={filterError} onRetry={filter.retry} />}


            <div className="chat-columns">
                {pinned.map(conversation => (
                    <div className="chat-column chat-column--pinned" key={conversation.id}>

                        <ChatConversationRow
                            conversation={conversation}
                            active={false}
                            header
                            onSelect={() => { /* already shown, in this very column */ }}
                            onRename={title => { patch(conversation.id, { title }).catch(report('Could not rename the conversation')); }}
                            onTogglePin={() => togglePin(conversation.id, true)}
                        />
                        <ChatConversationPane
                            {...paneProps}
                            conversationId={conversation.id}
                            conversation={conversation}
                            responseTokenLimit={responseTokenLimits.get(conversation.id)}
                        />
                    </div>
                ))}

                <div className="chat-column chat-column--main">
                    <ChatConversationList
                        conversations={unpinned}
                        activeId={visibleActiveId}
                        loading={loading}
                        onSelect={setActiveId}
                        onRename={(id, title) => { patch(id, { title }).catch(report('Could not rename the conversation')); }}
                        onTogglePin={id => togglePin(id, false)}
                    />

                    <ChatConversationPane
                        {...paneProps}
                        conversationId={visibleActiveId}
                        conversation={activeConversation}
                        responseTokenLimit={responseTokenLimits.get(visibleActiveId)}
                        onRequestAgent={requestAgent}
                        promptRef={mainPromptRef}
                    />
                </div>
            </div>


        </div>
    );
};
