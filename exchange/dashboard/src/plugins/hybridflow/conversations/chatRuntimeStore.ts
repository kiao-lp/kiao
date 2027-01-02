import type { HarnessConversationMessage } from 'kiao-worker';
import { applyFrame, emptyRuntime, type ConversationRuntime } from './chatConversationReducer';

// Render streamed output at most once per interval while preserving every delta in wire order.
const OUTPUT_INTERVAL_MS = 50;

export function createChatRuntimeStore() {
    const runtimes = new Map<string, ConversationRuntime>();
    const buffered = new Map<string, ConversationRuntime>();
    const listeners = new Map<string, Set<() => void>>();
    const runningListeners = new Set<() => void>();
    let runningIds = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const publish = (id: string, next: ConversationRuntime | undefined) => {
        const previous = runtimes.get(id);
        if (previous === next) return;
        if (next) runtimes.set(id, next);
        else runtimes.delete(id);

        if (!!previous?.running !== !!next?.running) {
            runningIds = new Set(runningIds);
            if (next?.running) runningIds.add(id);
            else runningIds.delete(id);
            runningListeners.forEach(listener => listener());
        }
        listeners.get(id)?.forEach(listener => listener());
    };

    const update = (id: string, edit: (runtime: ConversationRuntime | undefined) => ConversationRuntime | undefined) => {
        const next = edit(buffered.get(id) ?? runtimes.get(id));
        buffered.delete(id);
        publish(id, next);
    };

    const flushOutput = () => {
        timer = undefined;
        for (const [id, runtime] of buffered) {
            buffered.delete(id);
            publish(id, runtime);
        }
    };

    return {
        update,
        receive(frame: HarnessConversationMessage) {
            const id = frame.conversationId;
            if (frame.type !== 'output') {
                // A tool, permission request or turn boundary sees any preceding output immediately.
                update(id, runtime => applyFrame(runtime ?? emptyRuntime(id), frame));
                return;
            }
            const runtime = buffered.get(id) ?? runtimes.get(id) ?? emptyRuntime(id);
            const next = applyFrame(runtime, frame);
            if (runtime === next) return;
            buffered.set(id, next);
            timer ??= setTimeout(flushOutput, OUTPUT_INTERVAL_MS);
        },
        cancelOutput() {
            clearTimeout(timer);
            timer = undefined;
            buffered.clear();
        },
        getRuntime: (id: string) => runtimes.get(id),
        subscribe(id: string, listener: () => void) {
            const subscribers = listeners.get(id) ?? new Set();
            subscribers.add(listener);
            listeners.set(id, subscribers);
            return () => {
                subscribers.delete(listener);
                if (subscribers.size === 0) listeners.delete(id);
            };
        },
        getRunningIds: (): ReadonlySet<string> => runningIds,
        subscribeRunning(listener: () => void) {
            runningListeners.add(listener);
            return () => { runningListeners.delete(listener); };
        },
    };
}
