// Usage is specific to the account used by each harness.

import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { HarnessUsage } from 'kiao-worker';
import { WorkerError } from 'kiao-worker';
import { useWorkerClient } from '@kiao-dashboard-core';

export interface ChatUsageState {
    usage: HarnessUsage | null;
    loading: boolean;
    error: { message: string; requestId?: string } | null;
}

const EMPTY: ChatUsageState = { usage: null, loading: false, error: null };

interface ChatUsageValue {
    stateFor: (harness: string) => ChatUsageState;
    refresh: (harness: string, accountChanged?: boolean) => Promise<void>;
}

const ChatUsageContext = createContext<ChatUsageValue | null>(null);

/** Last manually refreshed usage. */
export const useChatUsage = (harness: string): ChatUsageState & { refresh: (accountChanged?: boolean) => Promise<void> } => {
    const ctx = useContext(ChatUsageContext);
    if (!ctx) throw new Error('useChatUsage must be used within an ChatUsageProvider');
    const { stateFor, refresh } = ctx;
    const refreshOwn = useCallback(
        (accountChanged?: boolean) => (harness ? refresh(harness, accountChanged) : Promise.resolve()),
        [harness, refresh],
    );
    return { ...(harness ? stateFor(harness) : EMPTY), refresh: refreshOwn };
};

export const ChatUsageProvider: React.FC<{ children?: ReactNode }> = ({ children }) => {
    const workerClient = useWorkerClient();
    const client = useRef(workerClient);
    client.current = workerClient;
    const [states, setStates] = useState<Record<string, ChatUsageState>>({});
    const pending = useRef(new Map<string, symbol>());

    const refresh = useCallback(async (harness: string, accountChanged = false) => {
        if (!harness) return;
        const request = Symbol(harness);
        pending.current.set(harness, request);
        setStates(all => ({
            ...all, [harness]: { usage: accountChanged ? null : all[harness]?.usage ?? null, loading: true, error: null },
        }));
        try {
            const usage = await client.current.getHarnessUsage(harness);
            if (pending.current.get(harness) !== request) return;
            setStates(all => ({ ...all, [harness]: { usage, loading: false, error: null } }));
        } catch (cause) {
            if (pending.current.get(harness) !== request) return;
            const error = cause instanceof WorkerError
                ? { message: cause.message, requestId: cause.requestId }
                : { message: 'Check the connection to the worker, then refresh again.' };
            setStates(all => ({ ...all, [harness]: { usage: all[harness]?.usage ?? null, loading: false, error } }));
        } finally {
            if (pending.current.get(harness) === request) pending.current.delete(harness);
        }
    }, []);

    const stateFor = useCallback(
        (harness: string): ChatUsageState => states[harness] ?? EMPTY,
        [states],
    );

    const value = useMemo<ChatUsageValue>(() => ({ stateFor, refresh }), [stateFor, refresh]);
    return <ChatUsageContext.Provider value={value}>{children}</ChatUsageContext.Provider>;
};
