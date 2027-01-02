
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PlusOutlined, SettingOutlined } from '@ant-design/icons';
import type { HarnessConversation } from 'kiao-worker';
import {
    AsyncList, ChatLoginPanel, IconButton, ToolPanelLink, TOOLBOX_PANEL_TITLE, TOOLBOX_TAB_ID, message, useConfirmation, useFileBrowsingPersistenceContext,
} from '@kiao-dashboard-core';
import { SessionBoardFilter, SessionPanelHeader } from '../components/SessionPanelHeader';
import { useAgents } from '../agentic-resources/Agents-ctx';
import { AGENTIC_RESOURCES_PANEL_ID } from '../constants';
import { conversationRemovalDescription, removalActions } from '../removalActions';
import { useChatSocketContext } from './ChatSocket-ctx';
import { useChatShow } from './ChatShow-ctx';
import { useUpdateChatDraft } from './ChatDrafts-ctx';
import { useChatConversations } from './useChatConversations';
import { useConversationBoardFilter } from './useConversationBoardFilter';
import { useHarnessOptions } from '../useHarnessOptions';
import { useChatAuth } from './useChatAuth';
import type { AIDefaults } from '../flowNodeSettings';
import { boardConversationLink } from './boardConversationLink';
import { useChatPreflight } from './useChatPreflight';

import {
    ChatConversationList, ChatConversationRow,
} from './ChatConversationList';
import { ChatConversationManager } from './ChatConversationManager';
import { ChatConversationPane } from './ChatConversationPane';
import { ChatAgentDialog } from './ChatAgentDialog';
import { ChatForkDialog } from './ChatForkDialog';
import './ChatPrompt.css';

type AgentRequest =
    | { kind: 'create'; folder: string; board: string | null; defaults?: AIDefaults; title?: string; afterCreate?: (conversation: HarnessConversation) => void }
    | { kind: 'fork'; source: HarnessConversation; messageId?: string; text?: string };

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const ChatPromptContent: React.FC = () => {
    const { currentPath } = useFileBrowsingPersistenceContext();
    const confirm = useConfirmation();
    const { socketState, onPromptDropped } = useChatSocketContext();
    const filter = useConversationBoardFilter();
    const { matches, hasTask, setEnabled: setFilterEnabled } = filter;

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
    const { harnesses, loading: harnessesLoading, loaded: harnessesLoaded, optionsFor } = useHarnessOptions();
    const { agents, loading: agentsLoading, error: agentsError } = useAgents();
    const needsHarness = harnessesLoaded && harnesses.length === 0;
    const needsAgent = !agentsLoading && !agentsError && !agents.some(agent => !agent.archived);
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

    // Resolve this tab's selection against live registry updates to its title and status.
    const activeConversation = useMemo(
        () => unpinned.find(entry => entry.id === activeId) ?? null,
        [unpinned, activeId],
    );
    const showClaudeLoginBanner = activeConversation?.harness === 'claude'
        || pinned.some(entry => entry.harness === 'claude')
        || (!activeConversation && pinned.length === 0 && harnesses.length === 1);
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
        setAgentRequest({ kind: 'create', folder: currentPath, board: boardForNewConversation, defaults: filter.defaults, title, afterCreate });
    }, [currentPath, boardForNewConversation, filter.defaults]);
    const forkConversation = useCallback((source: HarnessConversation, messageId?: string, text?: string) => {
        setAgentRequest({ kind: 'fork', source, messageId, text });
    }, []);
    const finishAgentRequest = () => {
        setAgentRequest(null);
        setTimeout(() => mainPromptRef.current?.focus(), 50);
    };

    const togglePin = (id: string, pinnedNow: boolean) => {
        patch(id, { pinned: !pinnedNow })
            .then(() => { if (pinnedNow) setActiveId(id); })
            .catch(report(pinnedNow ? 'Could not unpin the conversation' : 'Could not pin the conversation'));
    };
    const confirmRemoval = (conversation: HarnessConversation) => confirm({
        title: `Remove “${conversation.title || 'Untitled conversation'}”?`,
        description: conversationRemovalDescription,
        ...removalActions({
            archive: () => patch(conversation.id, { archived: true }),
            remove: () => remove(conversation.id),
        }),
    });

    const [returnedAttachments, setReturnedAttachments] = useState(() => new Map<string, string[]>());
    const onAttachmentsRestored = useCallback((id: string, restored: string[]) => {
        setReturnedAttachments(pending => {
            if (pending.get(id) !== restored) return pending;
            const next = new Map(pending);
            next.delete(id);
            return next;
        });
    }, []);
    useEffect(() => onPromptDropped((conversationId, text, attachments) => {
        updateDraft(conversationId, current => current ? `${text}\n\n${current}` : text);
        if (attachments.length) {
            setReturnedAttachments(pending => {
                const ids = [...(pending.get(conversationId) ?? []), ...attachments];
                return new Map(pending).set(conversationId, ids);
            });
        }
        const title = allConversations.find(entry => entry.id === conversationId)?.title || conversationId;
        message.error(`Could not send your message to “${title}”. You can resend it from that conversation when the service reconnects.`);
    }), [onPromptDropped, allConversations, updateDraft]);

    const paneProps = {
        currentPath,
        harnesses,
        optionsFor,
        onAttachmentsRestored,
        canStart,
        onFork: forkConversation,
        changeResponseTokenLimit,
    };
    const filterControl = (
        <SessionBoardFilter label="Filter conversations by board" checked={filter.enabled} onChange={setFilterEnabled}
            tooltip={filter.boardHandle ? 'Show conversations linked to this board or its tasks'
                : 'Show conversations with no board or task link'} />
    );
    const filterError = filter.error && 'Could not load board and task links.';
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
            {agentRequest?.kind === 'fork' && (
                <ChatForkDialog key={agentRequest.source.id} source={agentRequest.source}
                    harnesses={harnesses} harnessesLoading={harnessesLoading} onCancel={() => setAgentRequest(null)}
                    onConfirm={async (options, archiveSource) => {
                        const forked = await fork(agentRequest.source.id, { ...options, fromMessageId: agentRequest.messageId });
                        if (agentRequest.text !== undefined) updateDraft(forked.id, agentRequest.text);
                        if (filter.enabled && (options.task?.board ?? null) !== filter.boardSlug) setFilterEnabled(false);
                        if (archiveSource) {
                            await patch(agentRequest.source.id, { archived: true })
                                .catch(report('Fork created. Archiving the source failed. You can retry in Manage conversations'));
                        }
                        if (options.task) await filter.reloadBoard(options.task.board);
                        finishAgentRequest();
                    }} />
            )}
            {agentRequest?.kind === 'create' && (
                <ChatAgentDialog
                    title="New conversation"
                    initial={agentRequest.defaults}
                    pendingLabel="Starting conversation…"
                    allowDraft
                    harnesses={harnesses}
                    harnessesLoading={harnessesLoading}
                    onCancel={() => setAgentRequest(null)}
                    onConfirm={async ({ agent, ...settings }, useDraft, containerProfile) => {
                        if (!await canStart(settings.harness, containerProfile)) {
                            setAgentRequest(null);
                            return;
                        }
                        const created = await create({
                            folder: agentRequest.folder,
                            agentId: agent,
                            ...settings, ...(containerProfile && { containerProfile }),
                            useDraft: useDraft || undefined,
                            ...(agentRequest.board && {
                                ...boardConversationLink(agentRequest.board, agentRequest.defaults),
                                title: agentRequest.title,
                            }),
                        });
                        agentRequest.afterCreate?.(created);
                        if (agentRequest.board) await filter.reloadBoard(agentRequest.board);
                        finishAgentRequest();
                    }}
                />
            )}

            {claudeEnabled && (
                <ChatLoginPanel status={auth.status} onSignedIn={auth.refresh} showBanner={showClaudeLoginBanner} />
            )}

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

            <div role="status">
                {(needsHarness || needsAgent) && (
                    <div className="chat-setup-notice">
                        To start a conversation
                        <ul>
                            {needsHarness && (
                                <li>Install and enable a harness in <ToolPanelLink id={TOOLBOX_TAB_ID}>{TOOLBOX_PANEL_TITLE}</ToolPanelLink>.</li>
                            )}
                            {needsAgent && (
                                <li>Install an <ToolPanelLink id={AGENTIC_RESOURCES_PANEL_ID}>agent</ToolPanelLink>.</li>
                            )}
                        </ul>
                    </div>
                )}
            </div>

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
                            hasTask={hasTask(conversation.id)}
                            onSelect={() => { /* already shown, in this very column */ }}
                            onRename={title => { patch(conversation.id, { title }).catch(report('Could not rename the conversation')); }}
                            onTogglePin={() => togglePin(conversation.id, true)}
                            onRemove={() => confirmRemoval(conversation)}
                        />
                        <ChatConversationPane
                            {...paneProps}
                            conversationId={conversation.id}
                            conversation={conversation}
                            returnedAttachments={returnedAttachments.get(conversation.id)}
                            responseTokenLimit={responseTokenLimits.get(conversation.id)}
                        />
                    </div>
                ))}

                <div className="chat-column chat-column--main">
                    <ChatConversationList
                        conversations={unpinned}
                        activeId={visibleActiveId}
                        loading={loading}
                        hasTask={hasTask}
                        onSelect={setActiveId}
                        onRename={(id, title) => { patch(id, { title }).catch(report('Could not rename the conversation')); }}
                        onTogglePin={id => togglePin(id, false)}
                        onRemove={confirmRemoval}
                    />

                    <ChatConversationPane
                        {...paneProps}
                        conversationId={visibleActiveId}
                        conversation={activeConversation}
                        returnedAttachments={visibleActiveId ? returnedAttachments.get(visibleActiveId) : undefined}
                        responseTokenLimit={responseTokenLimits.get(visibleActiveId)}
                        onRequestAgent={requestAgent}
                        promptRef={mainPromptRef}
                    />
                </div>
            </div>


        </div>
    );
};
