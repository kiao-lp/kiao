import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { HarnessConversation } from 'kiao-worker';
import { useDashboardConfig, useToolBars, useWorkerClient } from '@kiao-dashboard-core';
import { CONVERSATIONS_TAB_ID } from './constants';

type ShowConversation = (target: string | HarnessConversation, initialPrompt?: string) => void;

export interface ChatShowValue {
    toShow: { conversation: HarnessConversation; initialPrompt?: string } | null;

    shown: () => void;
    showConversation: ShowConversation;
}

const ChatShowContext = createContext<ChatShowValue | null>(null);

export const useChatShow = (): ChatShowValue => {
    const ctx = useContext(ChatShowContext);
    if (!ctx) throw new Error('useChatShow must be used within a ChatShowProvider');
    return ctx;
};

export const useShowChat = (): ShowConversation => {
    const { showConversation } = useChatShow();
    const { chatEnabled } = useDashboardConfig();
    const { showTab } = useToolBars();
    return useCallback<ShowConversation>((target, initialPrompt) => {
        if (!chatEnabled || !target) return;
        showConversation(target, initialPrompt);
        showTab(CONVERSATIONS_TAB_ID);
    }, [chatEnabled, showConversation, showTab]);
};

export const ChatShowProvider: React.FC<{ children?: ReactNode }> = ({ children }) => {
    const client = useWorkerClient();
    const [toShow, setToShow] = useState<ChatShowValue['toShow']>(null);

    const shown = useCallback(() => setToShow(null), []);

    const showConversation = useCallback<ShowConversation>((target, initialPrompt) => {
        if (typeof target !== 'string') {
            setToShow({ conversation: target, initialPrompt });
            return;
        }
        client.getHarnessConversation(target)
            .then(conversation => setToShow({ conversation, initialPrompt }))
            .catch(error => console.error('Failed to read the conversation to show', target, error));
    }, [client]);

    const value = useMemo<ChatShowValue>(
        () => ({ toShow, shown, showConversation }),
        [toShow, shown, showConversation],
    );

    return <ChatShowContext.Provider value={value}>{children}</ChatShowContext.Provider>;
};
