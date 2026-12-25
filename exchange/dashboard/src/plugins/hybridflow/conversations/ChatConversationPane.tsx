// It is a component rather than the body of the panel because the panel shows several at once — a pinned conversation gets a column.

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Select, Button, Spin, Modal } from 'antd';
import { CompressOutlined, SendOutlined, StopOutlined, BulbOutlined, BulbFilled } from '@ant-design/icons';
import type {
    HarnessConversation, HarnessOptionsEntry, HarnessPermissionMode,
} from 'kiao-worker';
import { IconButton, lazyComponent, markdownLinkDropHandlers, Tooltip, useStickToBottom, VoiceInputButton, message } from '@kiao-dashboard-core';
import { localizeNoticeDateTimes } from '@kiao-dashboard-kit/date-time';
import { effortProblem, effortsForSelection, permissionModeHelp } from '../flowNodeSettings';
import { useChatConversation } from './useChatConversation';
import type { SendOptions } from './useChatConversation';
import { useChatChainRuns } from './ChatChainRuns-ctx';
import { useChatDraft, useUpdateChatDraft } from './ChatDrafts-ctx';
import type { ConversationRuntime } from './chatConversationReducer';
import type { ChatMessage } from './chatMessages';
import { ChatMessageList } from './ChatMessageList';
import { ChatConversationDetails } from './ChatConversationDetails';
import { ChatBackgroundTasks } from './ChatBackgroundTasks';
import { ChatPermissionRequests } from './ChatPermissionRequests';
import { ChatErrorNotice } from './ChatErrorNotice';
import { ChatResponseTokenLimit } from './ChatResponseTokenLimit';
import { ShareBrowser } from './browser/ShareBrowser';
import {
    ChatAttachButton, ChatAttachmentStrip, filesFromDrop, filesFromPaste, useChatAttachments,
} from './ChatAttachments';


const ChatPendingForm = lazyComponent(() => import('./ChatPendingForm'));

const DEFAULT_PERMISSION_MODE: HarnessPermissionMode = 'manual';

const PERMISSION_MODE_SHORT: Record<string, string> = {
    manual: 'Manual',
    manualLive: 'Live',
    bypassPermissions: 'Bypass',
};

// The grip is a few pixels in the one corner the Send button crowds, and it only ever grows the box
const MIN_PROMPT_HEIGHT = 58;
/** How far one arrow-key press moves the bar — a line or so of the box's own text. */
const PROMPT_HEIGHT_STEP = 24;
/**
 * What the box is never allowed to take from the column it is in: the controls row underneath it,.
 * Without it a box dragged past the column's own height pushes its own toolbar out of the bottom of.
 */
const PROMPT_HEIGHT_ROOM = 120;

export interface ChatConversationPaneProps {

    conversationId: string | null;

    conversation: HarnessConversation | null;

    currentPath: string;

    harnesses: HarnessOptionsEntry[];

    optionsFor: (harness: string) => HarnessOptionsEntry;

    returnedAttachments?: string[];
    onAttachmentsRestored: (conversationId: string, ids: string[]) => void;

    onRequestAgent?: (title: string, afterCreate: (conversation: HarnessConversation) => void) => void;

    canStart?: (harness: string, containerProfile?: string) => Promise<boolean>;

    promptRef?: React.RefObject<HTMLTextAreaElement | null>;

    onFork: (source: HarnessConversation, messageId?: string, text?: string) => void;

    responseTokenLimit?: string;

    changeResponseTokenLimit: (id: string | null, limit: string | undefined) => void;
}

export const ChatConversationPane = memo(function ChatConversationPane({
    conversationId, conversation, currentPath, harnesses, optionsFor,
    returnedAttachments, onAttachmentsRestored, onRequestAgent, canStart, promptRef, onFork, responseTokenLimit, changeResponseTokenLimit,
}: ChatConversationPaneProps) {
    const {
        conversation: detail, messages, liveMessages, running, background, permissionRequests, lastError,
        notice: driverNotice, browser,
        loading: transcriptLoading, send, sendBetween, sendFollowUp, clearQueue, queue, stop, decidePermission,
    } = useChatConversation(conversationId);
    const pendingId = !running && detail?.id === conversationId ? detail.pendingFormId : undefined;
    const pendingForm = pendingId && detail?.messages.findLast(entry => entry.turnId === pendingId && entry.form)?.form;
    const { runs, stop: stopRun } = useChatChainRuns();
    const suspendedHere = useMemo(
        () => runs.find(candidate => candidate.state === 'suspended' && candidate.chat === conversationId),
        [runs, conversationId],
    );
    const prompt = useChatDraft(conversationId);
    const updateDraft = useUpdateChatDraft();
    const setPrompt = useCallback((edit: React.SetStateAction<string>) => {
        updateDraft(conversationId, edit);
    }, [conversationId, updateDraft]);
    const [overrides, setOverrides] = useState<{ id: string | null; options: SendOptions } | null>(null);
    const [authPending, setAuthPending] = useState(false);
    const [delivery, setDelivery] = useState<'steer' | 'followUp'>('steer');
    const files = useChatAttachments();
    const [dragOver, setDragOver] = useState(false);

    const harness = conversation?.harness ?? '';
    const harnessAvailable = harnesses.some(entry => entry.value === harness);
    const own = optionsFor(harness);
    const profile = own.profiles?.find(one => one.id === conversation?.profileId);
    const model = conversation?.model ?? '';
    const capabilities = profile?.models.find(one => one.value === model)?.capabilities ?? own.capabilities;
    const snapshot = conversation?.agentVersion;
    const needsAgent = !!conversation && (!(snapshot?.commit || snapshot?.draftId) || !harnessAvailable);
    const chosen = overrides?.id === conversationId ? overrides.options : undefined;
    const effort = chosen?.effort ?? conversation?.effort ?? '';
    const efforts = effortsForSelection(own, conversation?.profileId, model);
    const effortError = effortProblem(harness, efforts, effort);
    const effortErrorId = React.useId();
    const effortOptions = harness !== 'vibe' && effort && !efforts.some(option => option.value === effort)
        ? [...efforts, { value: effort, label: effort }]
        : efforts;

    const preferredMode = chosen?.permissionMode ?? conversation?.permissionMode ?? DEFAULT_PERMISSION_MODE;
    const offeredMode = own.permissionModes.find(mode => mode.value === preferredMode)
        ?? own.permissionModes.find(mode => mode.value === DEFAULT_PERMISSION_MODE)
        ?? own.permissionModes[0];
    const permissionMode = (offeredMode?.value ?? preferredMode) as HarnessPermissionMode;
    const permissionModeOptions = own.permissionModes.map(mode => ({
        value: mode.value as HarnessPermissionMode,
        label: PERMISSION_MODE_SHORT[mode.value] ?? mode.label,
        title: '',
    }));
    const thinking = chosen?.thinking ?? conversation?.thinking ?? true;
    const sendOptions: SendOptions = { effort: effort || undefined, thinking, permissionMode };

    useEffect(() => {
        setOverrides(null);
    }, [conversationId, conversation?.effort, conversation?.permissionMode, conversation?.thinking]);

    const changeTurnSettings = (patch: SendOptions) => {
        setOverrides(previous => ({
            id: conversationId,
            options: { ...(previous?.id === conversationId ? previous.options : {}), ...patch },
        }));
    };

    const mustWait = running && capabilities?.steer === false && !capabilities.followUp;
    const boxPurpose = mustWait ? 'Draft the next message…' : running
        ? 'Add to what the turn is doing…'
        : conversationId ? 'Continue the conversation…' : 'Write a message…';

    const sendHelp = mustWait ? 'Wait for the current turn to finish before sending your message.' : running
        ? 'The running turn reads this at its next step, keeping its current settings.'
        : files.uploading ? 'Waiting for the attachments to finish uploading' : '';

    const [dismissedError, setDismissedError] = useState<ConversationRuntime['lastError']>(null);
    const notice = lastError === dismissedError || (pendingForm && lastError?.code === 'form_reply_failed') ? null : lastError;

    // The transcript follows the newest message only for a reader who is at the bottom of it — see useStickToBottom.
    const transcript = useMemo(() => [messages, liveMessages], [messages, liveMessages]);
    const stick = useStickToBottom(transcript);
    const intro = useMemo(() => conversation && (
        <ChatConversationDetails key={conversation.id} conversation={conversation} detail={detail} harnessOptions={own} />
    ), [conversation, detail, own]);
    const forkFromMessage = useCallback((message: ChatMessage) => {
        if (conversation) onFork(conversation, message.id, message.content);
    }, [conversation, onFork]);
    const ownTextareaRef = useRef<HTMLTextAreaElement>(null);
    const textareaRef = promptRef ?? ownTextareaRef;

    const [promptHeight, setPromptHeight] = useState<number | null>(null);
    // Where the drag started, in the pointer's coordinates and in the box's.
    const dragFrom = useRef<{ pointerY: number; height: number } | null>(null);

    const maxPromptHeight = () => {
        const pane = textareaRef.current?.closest('.chat-pane')?.getBoundingClientRect().height ?? 0;
        const ceiling = pane > PROMPT_HEIGHT_ROOM ? pane - PROMPT_HEIGHT_ROOM : window.innerHeight * 0.7;
        return Math.round(Math.max(ceiling, MIN_PROMPT_HEIGHT));
    };

    const clampHeight = (height: number) => Math.min(Math.max(height, MIN_PROMPT_HEIGHT), maxPromptHeight());

    const currentHeight = () => promptHeight
        || textareaRef.current?.getBoundingClientRect().height
        || MIN_PROMPT_HEIGHT;

    const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
        // Captured on the bar, so a pointer that runs off it — or off the panel — keeps resizing until it is let go, instead of dropping.
        e.currentTarget.setPointerCapture?.(e.pointerId);
        dragFrom.current = { pointerY: e.clientY, height: currentHeight() };
        // Otherwise the drag selects the transcript it is dragged across.
        e.preventDefault();
    };

    const onResize = (e: React.PointerEvent<HTMLDivElement>) => {
        const from = dragFrom.current;
        if (!from) return;
        setPromptHeight(clampHeight(from.height + (from.pointerY - e.clientY)));
    };

    const endResize = (e: React.PointerEvent<HTMLDivElement>) => {
        dragFrom.current = null;
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    };

    // The bar is a control and not just a texture, so it answers the arrow keys too — a pointer drag is not the only way to reach.
    const resizeByKey = (e: React.KeyboardEvent) => {
        const step = e.key === 'ArrowUp' ? PROMPT_HEIGHT_STEP : e.key === 'ArrowDown' ? -PROMPT_HEIGHT_STEP : 0;
        if (!step) return;
        e.preventDefault();
        setPromptHeight(clampHeight(currentHeight() + step));
    };

    useEffect(() => {
        if (conversationId && returnedAttachments) {
            files.restore(returnedAttachments);
            onAttachmentsRestored(conversationId, returnedAttachments);
        }
    }, [conversationId, returnedAttachments, onAttachmentsRestored, files.restore]);

    // A prompt typed with no conversation selected makes one first.
    const [pendingPrompt, setPendingPrompt] = useState<{ id: string; draft: string; opts: SendOptions } | null>(null);

    useEffect(() => {
        if (!pendingPrompt || pendingPrompt.id !== conversationId) return;
        setPendingPrompt(null);
        send(pendingPrompt.draft.trim(), pendingPrompt.opts);
        // Keep the draft if the pane unmounts before it can send, or if the draft has since changed.
        updateDraft(null, current => current === pendingPrompt.draft ? '' : current);
    }, [pendingPrompt, conversationId, send, updateDraft]);

    // Nothing to send, or nothing that can be sent yet.
    const canCompose = running || (conversationId ? !!conversation && !needsAgent : !!onRequestAgent);
    const canSend = !effortError && !mustWait && !authPending && canCompose && (running
        ? !!prompt.trim()
        : (!!prompt.trim() || files.ids.length > 0) && !files.uploading);

    // A between the service refused reached nobody, so the text is the user's again.
    const sentBetween = useRef<{ conversationId: string | null; text: string } | null>(null);
    useEffect(() => {
        const sent = sentBetween.current;
        if (!sent || sent.conversationId !== conversationId || lastError?.code !== 'no_running_turn') return;
        sentBetween.current = null;
        setPrompt(current => (current ? `${sent.text}\n\n${current}` : sent.text));
    }, [conversationId, lastError, setPrompt]);


    const checkingAuth = useRef(false);
    const sendTarget = useRef('');
    sendTarget.current = JSON.stringify([
        conversationId, harness, prompt, running, effort, permissionMode, thinking, responseTokenLimit, canCompose,
        files.attachments.map(file => [file.key, file.stored?.id, file.error]),
    ]);
    const doSend = async () => {
        const text = prompt.trim();
        if (!canSend || checkingAuth.current) return;
        if (!running && harness === 'codex' && canStart) {
            const target = sendTarget.current;
            checkingAuth.current = true;
            setAuthPending(true);
            try {
                if (!await canStart(harness, conversation?.containerProfile)) return;
                // The user can switch conversations or edit while the host is being checked.
                if (sendTarget.current !== target) return;
            } finally {
                checkingAuth.current = false;
                setAuthPending(false);
            }
        }
        // Into the turn that is running, rather than starting one.
        if (running) {
            setPrompt('');
            stick.follow();
            sentBetween.current = { conversationId, text };
            if (delivery === 'followUp' && capabilities?.followUp) sendFollowUp(text); else sendBetween(text);
            return;
        }
        const messageOptions = {
            attachments: files.ids,
            ...(responseTokenLimit && { responseTokenLimit }),
        };
        if (!conversationId) {
            const [title] = text.split('\n', 1);
            onRequestAgent?.(title, created => {
                files.clear();
                stick.follow();
                if (responseTokenLimit) {
                    changeResponseTokenLimit(created.id, responseTokenLimit);
                    changeResponseTokenLimit(null, undefined);
                }
                setPendingPrompt({ id: created.id, draft: prompt, opts: messageOptions });
            });
            return;
        }
        // The authorization check can outlive the pane that started it.
        setPrompt(current => current === prompt ? '' : current);
        files.clear();
        stick.follow();
        const opts = { ...sendOptions, ...messageOptions };
        if (!suspendedHere) {
            send(text, opts);
            return;
        }
        const runId = suspendedHere.id;
        Modal.confirm({
            title: 'Carry on with the board?',
            content: 'Use this message as the task’s next turn and continue the chain after it succeeds.',
            okText: 'Yes, carry on',
            cancelText: 'No, this message only',
            onOk: () => send(text, { ...opts, resumeRunId: runId }),
            onCancel: () => { stopRun(runId); send(text, opts); },
        });
    };

    // Files arriving from a paste, a drop or the picker.
    const takeFiles = (incoming: File[]) => {
        if (!incoming.length) return;
        files.add(incoming).forEach(refusal => message.warning(`Not attached: ${refusal}`));
    };

    const handlePaste = (e: React.ClipboardEvent) => {
        const pasted = filesFromPaste(e.clipboardData);
        if (!pasted.length) return;
        // Only when this is a paste of files and not of text — see filesFromPaste.
        e.preventDefault();
        takeFiles(pasted);
    };

    // Internal links belong in the prompt. The outer pane handles attachments.
    const linkDrop = markdownLinkDropHandlers(prompt, setPrompt);

    const handleDrop = (e: React.DragEvent) => {
        const dropped = filesFromDrop(e.dataTransfer);
        setDragOver(false);
        if (!dropped.length) return;
        e.preventDefault();
        takeFiles(dropped);
    };

    // Both are needed for a drop to fire at all: without preventDefault on dragover the browser navigates to the file instead,.
    const handleDragOver = (e: React.DragEvent) => {
        if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
        e.preventDefault();
        setDragOver(true);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            doSend();
        }
    };

    return (
        <div
            className={`chat-pane${dragOver ? ' chat-pane--drag-over' : ''}`}
            onDragOver={handleDragOver}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
        >
            {/* Shown only while something is being dragged over the column, so the drop has a visible target rather than being a thing. */}
            {dragOver && (
                <div className="chat-drop-overlay">Drop to attach to your next message</div>
            )}

            {/* Message history — the spinner only ever stands in for a transcript on its way ── */}
            {conversationId && transcriptLoading ? (
                <div className="chat-messages-loading"><Spin size="small" /></div>
            ) : (
                <ChatMessageList
                    messages={messages}
                    liveMessages={liveMessages}
                    stick={stick}
                    folder={conversation?.folder ?? currentPath}
                    conversationId={conversationId}
                    intro={intro}
                    onFork={conversation && !running ? forkFromMessage : undefined}
                />
            )}

            <ChatPermissionRequests requests={permissionRequests} onDecide={decidePermission} />
            {conversationId && pendingId && pendingForm && (
                <ChatPendingForm key={pendingId} conversationId={conversationId} requestId={pendingId}
                    form={pendingForm} lastError={lastError} />
            )}

            <ChatErrorNotice error={notice} onDismiss={() => setDismissedError(lastError)} />

            <ChatBackgroundTasks tasks={background} />
            {running && (queue ?? []).length > 0 && <div className="chat-queue" data-testid="chat-queue">
                {(queue ?? []).map(item => <div key={item.id}><strong>{item.state}</strong> · {item.text}</div>)}
                {running && queue.some(item => item.state === 'pending') && <Button size="small" onClick={clearQueue}>Cancel pending messages</Button>}
            </div>}

            {/* The driver's own remark about the live turn — a silence naming itself. */}
            {running && driverNotice && (
                <div className="chat-driver-notice" role="status">
                    <Spin size="small" />
                    <span className="chat-driver-notice-text">{localizeNoticeDateTimes(driverNotice)}</span>
                </div>
            )}


            {needsAgent && !running && <Button size="small" onClick={() => onFork(conversation)}>
                Fork with an agent
            </Button>}

            <div className="chat-input-area">

                <Tooltip title={<><strong>Resize message box</strong>: Drag or use the arrow keys to adjust its height.</>} trigger={['hover', 'focus']}>
                <div
                    className="chat-prompt-grip"
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="Resize the message box"
                    tabIndex={0}
                    onPointerDown={startResize}
                    onPointerMove={onResize}
                    onPointerUp={endResize}
                    onPointerCancel={endResize}
                    onKeyDown={resizeByKey}
                /></Tooltip>

                <ChatAttachmentStrip
                    attachments={files.attachments}
                    onRemove={files.remove}
                    disabled={running}
                />
                <Tooltip title={<><strong>Message</strong>: Press Ctrl+Enter or Command+Enter to send.</>} trigger={['hover', 'focus']}>
                <textarea
                    ref={textareaRef}
                    className="chat-textarea"
                    value={prompt}
                    onChange={e => setPrompt(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onPaste={handlePaste}
                    {...linkDrop}
                    placeholder={mustWait ? boxPurpose : `${boxPurpose} (Ctrl+Enter)`}
                    aria-label={running && !mustWait ? 'Message for the running turn' : 'Message for the agent'}
                    disabled={!canCompose}
                    rows={3}
                    style={promptHeight === null ? undefined : { height: promptHeight }}
                /></Tooltip>

                {effortError && <div role="alert" id={effortErrorId}>{effortError}</div>}
                <div className="chat-controls">
                    {profile && profile.status !== 'ready' && <span role="status">{profile.message || profile.status}</span>}
                    {running && capabilities?.followUp && <Tooltip title={<strong>Message delivery</strong>} trigger={['hover', 'focus']}>
                        <Select aria-label="Message delivery" size="small" value={delivery} onChange={setDelivery}
                            options={[{ value: 'steer', label: 'Steer now', title: '' }, { value: 'followUp', label: 'After current work', title: '' }]} />
                    </Tooltip>}
                    {canCompose && conversation && <>
                        {!running && capabilities?.compact && (
                            <IconButton label="Compact" tooltip={<><strong>Compact conversation</strong>: Summarize the history for the next turn.</>}
                                icon={<CompressOutlined />} disabled={!conversation.sessionId || !!effortError} onClick={() => send('/compact', sendOptions)} />
                        )}
                        <Tooltip title={<strong>Reasoning effort</strong>} trigger={['hover', 'focus']}><Select
                            aria-label="Reasoning effort"
                            aria-invalid={!!effortError}
                            aria-describedby={effortError ? effortErrorId : undefined}
                            status={effortError ? 'error' : undefined}
                            size="small"
                            placeholder="Effort"
                            value={effortError ? undefined : effort || undefined}
                            onChange={effort => changeTurnSettings({ effort })}
                            options={effortOptions.map(option => ({ ...option, title: '' }))}
                            className="chat-effort-select"
                            classNames={{ popup: { root: 'chat-select-popup' } }}
                            popupMatchSelectWidth={false}
                            disabled={running || effortOptions.length === 0}
                        /></Tooltip>
                        <Tooltip title={<><strong>Permission mode</strong>: {permissionModeHelp(permissionMode)}</>} trigger={['hover', 'focus']}>
                            <Select<HarnessPermissionMode>
                                size="small"
                                value={permissionMode}
                                onChange={permissionMode => changeTurnSettings({ permissionMode })}
                                options={permissionModeOptions}
                                className={'chat-permission-select' + (permissionMode === 'bypassPermissions' ? ' chat-permission-select--bypass' : '')}
                                classNames={{ popup: { root: 'chat-select-popup' } }}
                                popupMatchSelectWidth={false}
                                disabled={running || permissionModeOptions.length === 0}
                                aria-label="Permission mode"
                            />
                        </Tooltip>
                        {(harness !== 'vibe' || efforts.some(option => option.value === 'off')) && <IconButton
                            label="Toggle extended thinking"
                            tooltip={<strong>{thinking ? 'Turn extended thinking off' : 'Turn extended thinking on'}</strong>}
                            type={thinking ? 'primary' : 'default'}
                            icon={thinking ? <BulbFilled /> : <BulbOutlined />}
                            onClick={() => changeTurnSettings({ thinking: !thinking })}
                            disabled={running}
                            aria-pressed={thinking}
                        />}
                    </>}
                    {canCompose && <ChatResponseTokenLimit
                        value={responseTokenLimit}
                        onChange={limit => changeResponseTokenLimit(conversationId, limit)}
                        disabled={running}
                    />}

                    <div className="chat-buttons">

                        {canCompose && conversation && browser && <ShareBrowser key={conversation.id} browser={browser}
                            conversationId={conversation.id} running={running}
                            isolated={!!conversation.containerProfile} suspended={!!suspendedHere} />}
                        <ChatAttachButton onFiles={takeFiles} disabled={running || !canCompose} />
                        <VoiceInputButton value={prompt} onChange={setPrompt} disabled={!canCompose} />

                        {running && (
                            <IconButton danger label="Stop" tooltip={<strong>Stop turn</strong>} icon={<StopOutlined />} onClick={stop} />
                        )}
                        <IconButton
                            type="primary"
                            icon={<SendOutlined />}
                            label="Send" tooltip={<><strong>Send</strong>{sendHelp && <>: {sendHelp}</>}</>}
                            onClick={doSend}
                            loading={authPending}
                            disabled={!canSend}
                        />
                    </div>
                </div>
            </div>
        </div>
    );
});
