import type { HarnessClientMessage, HarnessConversation, WorkerClient } from 'kiao-worker';
import type { ChatSocketContextValue } from '../conversations/ChatSocket-ctx';
import type { BoardDetailDto } from '../service';
import { BoardEvents, eventsMessage, initialMessage, type BoardEvent, type BoardMessage } from './boardEvents';

type Prompt = Extract<HarnessClientMessage, { type: 'prompt' }>;

// The worker closes the shared connection if any incoming frame exceeds 1 MiB.
const tooLarge = (frame: Prompt) => new TextEncoder().encode(JSON.stringify(frame)).length > (1 << 20);

interface SessionOptions {
    snapshot: BoardDetailDto;
    conversation: HarnessConversation;
    instructions: string;
    socket: Pick<ChatSocketContextValue, 'open' | 'runtimes' | 'sendAutomaticPrompt' | 'onRegistry' | 'onState'>;
    worker: Pick<WorkerClient, 'uploadHarnessAttachment'>;
    onProblem: (reason: string) => void;
}

export interface BoardSession {
    boardId: string;
    conversationId: string;
    events: BoardEvents;
    stop: () => void;
}

/** Send one turn at a time, including on harnesses that cannot accept mid-turn messages. */
export function startBoardSession({
    snapshot, conversation, instructions, socket, worker, onProblem,
}: SessionOptions): BoardSession | null {
    const boardId = snapshot.board.id;
    const conversationId = conversation.id;
    let current: BoardMessage | undefined = initialMessage(instructions, snapshot);
    let attachment: string | undefined;
    let uploading = false;
    const pending: BoardEvent[] = [];
    let busy = conversation.running || !!conversation.pendingFormId;
    let stopped = false;
    const unsubscribe: (() => void)[] = [];
    const events = new BoardEvents(batch => {
        pending.push(...batch);
        flush();
    });

    const stop = () => {
        stopped = true;
        events.stop();
        unsubscribe.splice(0).forEach(dispose => dispose());
    };

    const fail = (reason: string) => {
        stop();
        onProblem(reason);
    };

    async function attach({ json, filename }: BoardMessage) {
        uploading = true;
        try {
            const file = new Blob([json], { type: 'application/json' });
            attachment = (await worker.uploadHarnessAttachment(file, filename)).id;
        } catch (cause) {
            if (!stopped) fail(`Could not attach ${filename}. ${cause instanceof Error ? cause.message : String(cause)}`);
            return;
        }
        uploading = false;
        // A manual turn or a stop can occur while the file is uploading.
        flush();
    }

    function flush() {
        if (stopped || busy || uploading || socket.runtimes.getRuntime(conversationId)?.running) return;
        if (!current && pending.length) current = eventsMessage(boardId, pending.splice(0));
        if (!current) return;
        const { intro, json, filename } = current;
        const frame: Prompt = {
            type: 'prompt', conversationId,
            prompt: intro + (attachment ? `Read the attached ${filename} for the board data.` : json),
            ...(attachment ? { attachments: [attachment] } : {}),
        };
        if (tooLarge(frame)) {
            if (attachment || tooLarge({ ...frame, prompt: intro })) {
                fail('The instructions exceed the 1 MiB message limit. Shorten them and try again.');
            } else {
                void attach(current);
            }
            return;
        }
        busy = true;
        if (!socket.sendAutomaticPrompt(frame)) {
            fail('The conversation is offline. Reconnect and restart interactive mode.');
            return;
        }
        current = undefined;
        attachment = undefined;
    }

    socket.open(conversationId);
    let lastError = socket.runtimes.getRuntime(conversationId)?.lastError;
    unsubscribe.push(socket.runtimes.subscribe(conversationId, () => {
        const error = socket.runtimes.getRuntime(conversationId)?.lastError;
        if (error && error !== lastError) fail(error.message);
        lastError = error;
    }));
    unsubscribe.push(socket.onRegistry(frame => {
        if (frame.conversationId !== conversationId) return;
        if (frame.type === 'conversation_deleted' || frame.conversation.archived) {
            fail('The primary conversation is no longer available. Check Board settings → Options.');
            return;
        }
        // The registry follows the settling frame and includes any form awaiting a human answer.
        busy = frame.conversation.running || !!frame.conversation.pendingFormId;
        flush();
    }));
    const unwatch = socket.onState(state => {
        if (state !== 'open') fail('The conversation disconnected. Reconnect and restart interactive mode.');
    });
    if (stopped) unwatch();
    else unsubscribe.push(unwatch);
    flush();
    return stopped ? null : { boardId, conversationId, events, stop };
}
