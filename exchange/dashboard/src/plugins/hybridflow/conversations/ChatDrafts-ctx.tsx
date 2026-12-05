import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

interface ChatDraftsValue {
    drafts: ReadonlyMap<string | null, string>;
    updateDraft: (id: string | null, edit: React.SetStateAction<string>) => void;
}

const ChatDraftsContext = createContext<ChatDraftsValue | null>(null);

export const useChatDrafts = (): ChatDraftsValue => {
    const value = useContext(ChatDraftsContext);
    if (!value) throw new Error('useChatDrafts must be used within a ChatDraftsProvider');
    return value;
};

export const ChatDraftsProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const [drafts, setDrafts] = useState(() => new Map<string | null, string>());
    const updateDraft = useCallback<ChatDraftsValue['updateDraft']>((id, edit) => {
        setDrafts(previous => {
            const current = previous.get(id) ?? '';
            const text = typeof edit === 'function' ? edit(current) : edit;
            if (text === current) return previous;
            const next = new Map(previous);
            if (text) next.set(id, text);
            else next.delete(id);
            return next;
        });
    }, []);

    const value = useMemo(() => ({ drafts, updateDraft }), [drafts, updateDraft]);
    return <ChatDraftsContext.Provider value={value}>{children}</ChatDraftsContext.Provider>;
};
