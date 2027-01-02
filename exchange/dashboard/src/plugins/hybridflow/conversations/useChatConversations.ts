import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
    HarnessConversation,
    HarnessConversationCreate,
    HarnessConversationFork,
    HarnessConversationPatch,
} from 'kiao-worker';
import { WorkerError } from 'kiao-worker';
import { useWorkerClient, useGlobalViewState } from '@kiao-dashboard-core';
import { useChatSocketContext } from './ChatSocket-ctx';

export interface ChatConversationsState {
    conversations: HarnessConversation[];
    allConversations: HarnessConversation[];
    activeId: string | null;
    setActiveId: (id: string | null) => void;
    loading: boolean;
    listFailed: boolean;

    create: (body: HarnessConversationCreate) => Promise<HarnessConversation>;

    show: (conversation: HarnessConversation) => void;

    fork: (id: string, body: HarnessConversationFork) => Promise<HarnessConversation>;

    patch: (id: string, body: HarnessConversationPatch) => Promise<HarnessConversation>;

    remove: (id: string) => Promise<void>;
    refresh: () => void;
}

/** Newest first — the order the service answers in, and the order the switcher shows. */
const byUpdatedAtDesc = (a: HarnessConversation, b: HarnessConversation): number =>
    b.updatedAt.localeCompare(a.updatedAt);

const upsert = (list: HarnessConversation[], conversation: HarnessConversation): HarnessConversation[] => {
    const held = list.find(entry => entry.id === conversation.id);
    if (held && held.updatedAt > conversation.updatedAt) return list;
    const without = list.filter(entry => entry.id !== conversation.id);
    return [...without, conversation].sort(byUpdatedAtDesc);
};

/** Task controls and the switcher follow the same worker registry. Only the switcher owns selection. */
export const useConversationRegistry = (enabled = true) => {
    const workerClient = useWorkerClient();
    const { onRegistry, close } = useChatSocketContext();
    const [registry, setRegistry] = useState<HarnessConversation[]>([]);
    const [loading, setLoading] = useState(true);
    const [listed, setListed] = useState(false);
    const [reloads, setReloads] = useState(0);

    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        setLoading(true);
        workerClient.listHarnessConversations(true)
            .then(list => {
                if (cancelled) return;
                setRegistry([...list].sort(byUpdatedAtDesc));
                setListed(true);
            })
            .catch(() => {
                if (cancelled) return;
                setRegistry([]);
                setListed(false);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; };
    }, [enabled, workerClient, reloads]);

    useEffect(() => {
        if (!enabled) return;
        return onRegistry(msg => {
            if (msg.type === 'conversation') {
                setRegistry(prev => upsert(prev, msg.conversation));
                return;
            }
            setRegistry(prev => prev.filter(entry => entry.id !== msg.conversationId));
            close(msg.conversationId);
        });
    }, [enabled, onRegistry, close]);

    const remember = useCallback((conversation: HarnessConversation) => {
        setRegistry(prev => upsert(prev, conversation));
    }, []);

    const patch = useCallback(async (id: string, body: HarnessConversationPatch) => {
        const updated = await workerClient.patchHarnessConversation(id, body);
        setRegistry(prev => prev.some(entry => entry.id === id) ? upsert(prev, updated) : prev);
        return updated;
    }, [workerClient]);

    const remove = useCallback(async (id: string) => {
        try {
            await workerClient.deleteHarnessConversation(id);
        } catch (error) {
            if (!(error instanceof WorkerError) || error.response.status !== 404) throw error;
        }
        setRegistry(prev => prev.filter(entry => entry.id !== id));
        close(id);
    }, [workerClient, close]);

    const refresh = useCallback(() => setReloads(n => n + 1), []);

    return { registry, loading, listFailed: !loading && !listed, listed, remember, patch, remove, refresh };
};

const TAB_SELECTION_KEY = 'kiao.chat.activeConversationId';

function readTabSelection(lastOpened: string | null): string | null {
    try {
        const stored = window.sessionStorage.getItem(TAB_SELECTION_KEY);
        // An empty value remembers that this tab's main column has no selection.
        return stored === null ? lastOpened : stored || null;
    } catch {
        return lastOpened;
    }
}

export const useChatConversations = (matches?: (id: string) => boolean): ChatConversationsState => {
    const workerClient = useWorkerClient();
    const { registry, loading, listed, listFailed, remember, patch, remove, refresh } = useConversationRegistry();
    const allConversations = useMemo(() => matches ? registry.filter(entry => matches(entry.id)) : registry, [registry, matches]);
    const conversations = useMemo(() => allConversations.filter(entry => !entry.archived), [allConversations]);
    const [chatView, setChatView] = useGlobalViewState('chat', {
        activeConversationId: null as string | null,
    });
    const [activeId, setTabActiveId] = useState(() => readTabSelection(chatView?.activeConversationId ?? null));
    useEffect(() => {
        try {
            window.sessionStorage.setItem(TAB_SELECTION_KEY, activeId ?? '');
        } catch {
            // The open panel still owns its selection when browser storage is unavailable.
        }
    }, [activeId]);

    const setActiveId = useCallback((id: string | null) => {
        setTabActiveId(id);
        // Only opening a conversation sets the default for a fresh tab. Registry cleanup is local.
        if (id !== null) setChatView(prev => ({ ...prev, activeConversationId: id }));
    }, [setChatView]);

    // A filtered-out selection can be restored when its board becomes visible again.
    useEffect(() => {
        if (loading || !listed || !activeId) return;
        if (!registry.some(entry => entry.id === activeId && !entry.archived)) setActiveId(null);
    }, [loading, listed, activeId, registry, setActiveId]);

    // record here means the switcher never waits on a frame to show what was just made.
    const show = useCallback((conversation: HarnessConversation) => {
        remember(conversation);
        setActiveId(conversation.id);
    }, [remember, setActiveId]);

    const create = useCallback(async (body: HarnessConversationCreate) => {
        const created = await workerClient.createHarnessConversation(body);
        show(created);
        return created;
    }, [workerClient, show]);

    const fork = useCallback(async (id: string, body: HarnessConversationFork) => {
        const forked = await workerClient.forkHarnessConversation(id, body);
        show(forked);
        return forked;
    }, [workerClient, show]);

    return useMemo(() => ({
        conversations,
        allConversations,
        activeId,
        setActiveId,
        loading,
        listFailed,
        create,
        show,
        fork,
        patch,
        remove,
        refresh,
    }), [conversations, allConversations, activeId, setActiveId, loading, listFailed, create, show, fork, patch, remove, refresh]);
};
