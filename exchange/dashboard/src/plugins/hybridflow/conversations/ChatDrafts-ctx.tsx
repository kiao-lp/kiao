import React, { createContext, useContext, useState, useSyncExternalStore } from 'react';

function createDrafts() {
    const drafts = new Map<string | null, string>();
    const listeners = new Set<() => void>();

    return {
        getDraft: (id: string | null) => drafts.get(id) ?? '',
        updateDraft(id: string | null, edit: React.SetStateAction<string>) {
            const current = drafts.get(id) ?? '';
            const text = typeof edit === 'function' ? edit(current) : edit;
            if (text === current) return;
            if (text) drafts.set(id, text);
            else drafts.delete(id);
            listeners.forEach(listener => listener());
        },
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}

const ChatDraftsContext = createContext<ReturnType<typeof createDrafts> | null>(null);

const useChatDrafts = () => {
    const value = useContext(ChatDraftsContext);
    if (!value) throw new Error('useChatDrafts must be used within a ChatDraftsProvider');
    return value;
};

export const useUpdateChatDraft = () => useChatDrafts().updateDraft;

export function useChatDraft(id: string | null) {
    const { subscribe, getDraft } = useChatDrafts();
    return useSyncExternalStore(subscribe, () => getDraft(id));
}

export const ChatDraftsProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const [drafts] = useState(createDrafts);
    return <ChatDraftsContext.Provider value={drafts}>{children}</ChatDraftsContext.Provider>;
};
