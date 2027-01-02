// `GET /hybridflow-runner/conversations/{id}`; only the turn that is running comes over the socket.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
    HarnessQueuedMessage,
    HarnessConversationDetail,
    HarnessPermissionMode,
} from 'kiao-worker';
import { useWorkerClient } from '@kiao-dashboard-core';
import type { ChatMessage, PermissionRequest } from './chatMessages';
import { chatMessageFromTranscript } from './chatMessages';
import type { ConversationRuntime } from './chatConversationReducer';
import { useChatRuntime, useChatSocketContext } from './ChatSocket-ctx';
import type { BrowserShare } from './browser/share';

export interface SendOptions {
    effort?: string;
    thinking?: boolean;
    permissionMode?: HarnessPermissionMode;
    responseTokenLimit?: string;

    attachments?: string[];
    resumeRunId?: string;
}

export interface ChatConversationView {
    browser: BrowserShare;
    queue: HarnessQueuedMessage[];
    sendFollowUp: (text: string) => void;
    clearQueue: () => void;
    conversation: HarnessConversationDetail | null;
    liveTurnId: string | null;

    messages: ChatMessage[];
    liveMessages: ChatMessage[];
    running: boolean;


    permissionRequests: PermissionRequest[];

    lastError: ConversationRuntime['lastError'];

    notice: ConversationRuntime['notice'];
    loading: boolean;
    send: (promptText: string, opts: SendOptions) => void;
    /** Says something into the turn that is already running, without starting one. */
    sendBetween: (text: string) => void;
    stop: () => void;
    decidePermission: (requestId: string, behavior: 'allow' | 'deny', message?: string) => void;
}

/** Stable empty arrays, so a conversation with nothing pending does not re-render its readers. */
const NO_REQUESTS: PermissionRequest[] = [];
const NO_MESSAGES: ChatMessage[] = [];
const NO_QUEUE: HarnessQueuedMessage[] = [];

/** Delays before re-reading a transcript the hand-over needs and did not get, in order, holding at. */
const HANDOVER_RETRY_MS = [500, 1000, 2000, 4000, 8000, 15000];

export const useChatConversation = (conversationId: string | null): ChatConversationView => {
    const workerClient = useWorkerClient();
    const { open, clearSettledTurn, send: sendFrame, socketState, browser } = useChatSocketContext();
    const runtime = useChatRuntime(conversationId);
    const [detail, setDetail] = useState<HarnessConversationDetail | null>(null);
    const [loading, setLoading] = useState(conversationId !== null);
    const [handoverAttempt, setHandoverAttempt] = useState(0);

    const [seededId, setSeededId] = useState(conversationId);
    if (seededId !== conversationId) {
        setSeededId(conversationId);
        setDetail(null);
        setLoading(conversationId !== null);
        setHandoverAttempt(0);
    }

    useEffect(() => {
        // Watching is never given up here: a conversation the user switched away from must keep
        if (conversationId) open(conversationId);
    }, [conversationId, open]);

    const readTranscript = useCallback(async (id: string): Promise<HarnessConversationDetail | null> => {
        try {
            return await workerClient.getHarnessConversation(id);
        } catch {
            return null;
        }
    }, [workerClient]);

    useEffect(() => {
        if (!conversationId) return;
        let cancelled = false;
        setLoading(true);
        readTranscript(conversationId).then(next => {
            if (cancelled) return;
            // A start or sync can finish refreshing the transcript before this initial read returns.
            if (next) setDetail(current => current ?? next);
            setLoading(false);
        });
        return () => { cancelled = true; };
    }, [conversationId, readTranscript]);

    // A completed request can be answered from a different tab while offline.
    const previousSocket = useRef(socketState);
    const formRefusal = runtime?.lastError?.code === 'form_reply_failed' ? runtime.lastError : null;
    useEffect(() => {
        const reconnected = previousSocket.current !== 'open' && socketState === 'open';
        previousSocket.current = socketState;
        if (!conversationId || !detail?.pendingFormId || (!reconnected && !formRefusal)) return;
        let cancelled = false;
        readTranscript(conversationId).then(next => {
            if (!cancelled && next) setDetail(next);
        });
        return () => { cancelled = true; };
    }, [conversationId, readTranscript, detail?.pendingFormId, socketState, formRefusal]);

    const liveTurnId = runtime?.turnId ?? null;

    const settledTurnId = runtime && !runtime.running && !runtime.settled && (runtime.turnId || runtime.lastError)
        ? runtime.turnId ?? ''
        : null;

    const readTurn = useRef<string | null>(null);

    useEffect(() => {
        if (!conversationId) return;
        const liveTurnKey = liveTurnId && `${conversationId}|${liveTurnId}`;
        const forLiveTurn = !!liveTurnKey && readTurn.current !== liveTurnKey;
        if (!forLiveTurn && settledTurnId === null) return;
        let cancelled = false;
        let retry: ReturnType<typeof setTimeout> | undefined;
        readTranscript(conversationId).then(next => {
            if (cancelled) return;
            if (!next) {
                // The hand-over happens only against a transcript that actually arrived: marking the turn settled after a failed read would drop.
                if (settledTurnId !== null) {
                    retry = setTimeout(
                        () => setHandoverAttempt(attempt => attempt + 1),
                        HANDOVER_RETRY_MS[Math.min(handoverAttempt, HANDOVER_RETRY_MS.length - 1)],
                    );
                }
                return;
            }
            if (liveTurnKey) readTurn.current = liveTurnKey;
            setDetail(next);
            // No turn id means the prompt never reached a process — a refusal writes no transcript record, so there is nothing to hand over.
            if (settledTurnId) clearSettledTurn(conversationId, settledTurnId);
            setHandoverAttempt(0);
        });
        return () => { cancelled = true; clearTimeout(retry); };
    }, [conversationId, liveTurnId, settledTurnId, handoverAttempt, readTranscript, clearSettledTurn]);

    const messages = useMemo(() => detail?.messages.map(chatMessageFromTranscript) ?? NO_MESSAGES, [detail]);
    const recordedQueue = useMemo(() => detail?.messages.findLast(message => message.role === 'assistant')?.queue ?? NO_QUEUE, [detail]);

    const liveMessages = useMemo(() => {
        if (!runtime) return NO_MESSAGES;

        const live: ChatMessage[] = [];
        // A prompt of this tab's that nothing is coming for — refused, or queued behind a socket that is down.
        const unsent = runtime.pendingText && !runtime.running && !runtime.awaitingStart
            ? runtime.pendingText
            : '';
        const tail = messages.at(-1);
        // How many of the live turn's betweens the transcript already holds.
        let recordedBetweens = 0;
        while (recordedBetweens < messages.length
            && messages[messages.length - 1 - recordedBetweens].between) recordedBetweens += 1;
        // The live turn is what the transcript does not hold yet: the prompt that was sent, and the reply as it streams.
        if (runtime.awaitingStart || (!runtime.settled && !runtime.arrivedFinished)) {
            // The runtime's copy of the prompt is only wanted before the transcript's exists: between hitting send and the process starting.
            if (runtime.userText && tail?.role !== 'user') {
                live.push({
                    id: 'live-user',
                    role: 'user',
                    content: runtime.userText,
                    pending: runtime.userText === unsent,
                });
            }
            runtime.betweens.slice(recordedBetweens).forEach((text, i) => live.push({
                id: `live-between-${recordedBetweens + i}`,
                role: 'user',
                content: text,
                between: true,
            }));
            if (runtime.running || runtime.blocks.length) {
                live.push({
                    id: 'live-assistant',
                    role: 'assistant',
                    content: '',
                    blocks: runtime.blocks,
                    isStreaming: runtime.running,
                });
            }
        }
        const alreadyShown = (bubble: ChatMessage) =>
            bubble.role === 'user' && bubble.content === runtime.pendingText;
        if (runtime.pendingText && !live.some(alreadyShown) && !(tail && alreadyShown(tail))) {
            live.push({
                id: 'pending-user',
                role: 'user',
                content: runtime.pendingText,
                pending: runtime.pendingText === unsent,
            });
        }
        return live.length ? live : NO_MESSAGES;
    }, [messages, runtime]);

    const send = useCallback((promptText: string, opts: SendOptions) => {
        const prompt = promptText.trim();
        // A message of attachments and no words is a message: "what is this?" is what dropping a screenshot into a chat says,.
        if (!conversationId || (!prompt && !opts.attachments?.length)) return;
        sendFrame({ type: 'prompt', conversationId, prompt, ...opts });
    }, [conversationId, sendFrame]);

    const sendBetween = useCallback((text: string) => {
        const between = text.trim();
        if (!conversationId || !between) return;
        sendFrame({ type: 'between', conversationId, text: between });
    }, [conversationId, sendFrame]);

    const sendFollowUp = useCallback((text: string) => {
        if (conversationId && text.trim()) sendFrame({ type: 'follow_up', conversationId, text: text.trim() });
    }, [conversationId, sendFrame]);
    const clearQueue = useCallback(() => {
        if (conversationId) sendFrame({ type: 'clear_queue', conversationId });
    }, [conversationId, sendFrame]);

    const stop = useCallback(() => {
        if (!conversationId) return;
        sendFrame({ type: 'stop', conversationId });
    }, [conversationId, sendFrame]);

    const decidePermission = useCallback((requestId: string, behavior: 'allow' | 'deny', message?: string) => {
        if (!conversationId) return;
        sendFrame({ type: 'permission_decision', conversationId, requestId, behavior, message });
    }, [conversationId, sendFrame]);

    return useMemo(() => ({
        browser,
        conversation: detail,
        liveTurnId: runtime?.settled ? null : liveTurnId,
        messages,
        liveMessages,
        running: runtime?.running ?? false,
        permissionRequests: runtime?.permissionRequests ?? NO_REQUESTS,
        lastError: runtime?.lastError ?? null,
        notice: runtime?.notice ?? null,
        loading,
        send,
        sendBetween,
        sendFollowUp, clearQueue,
        queue: (runtime?.running || runtime?.queue?.length) ? runtime.queue ?? NO_QUEUE : recordedQueue,
        stop,
        decidePermission,
    }), [browser, detail, liveTurnId, messages, liveMessages, recordedQueue, runtime, loading, send, sendBetween, sendFollowUp, clearQueue, stop, decidePermission]);
};
