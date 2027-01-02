import { useEffect, useState } from 'react';
import type { HarnessConversationDetail } from 'kiao-worker';
import { AsyncList, useWorkerClient } from '@kiao-dashboard-core';
import { ChatMessageList } from './ChatMessageList';
import { chatMessageFromTranscript } from './chatMessages';

export const ChatConversationPreview = ({ conversationId }: { conversationId: string }) => {
    const client = useWorkerClient();
    const [transcript, setTranscript] = useState<HarnessConversationDetail | 'loading' | 'error'>('loading');
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let cancelled = false;
        client.getHarnessConversation(conversationId).then(
            detail => { if (!cancelled) setTranscript(detail); },
            () => { if (!cancelled) setTranscript('error'); },
        );
        return () => { cancelled = true; };
    }, [client, conversationId, attempt]);

    const detail = typeof transcript === 'string' ? null : transcript;
    return (
        <AsyncList
            loading={transcript === 'loading'}
            loadingLabel="Loading conversation"
            error={transcript === 'error' && 'The conversation could not be loaded.'}
            onRetry={() => {
                setTranscript('loading');
                setAttempt(value => value + 1);
            }}
            empty={detail?.messages.length === 0 && 'No messages in this conversation.'}
        >
            {detail && <ChatMessageList
                messages={detail.messages.map(chatMessageFromTranscript)}
                folder={detail.folder}
                conversationId={conversationId}
            />}
        </AsyncList>
    );
};
