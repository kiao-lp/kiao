import React, { useEffect, useState } from 'react';
import { CardList } from '@kiao-dashboard-core';
import type { HarnessConversationForm } from 'kiao-worker';
import { useChatSocketContext } from './ChatSocket-ctx';
import type { ConversationRuntime } from './chatConversationReducer';
import ChatForm from './ChatForm';
import styles from './ChatForm.module.css';

interface Props {
    conversationId: string;
    requestId: string;
    form: HarnessConversationForm;
    lastError: ConversationRuntime['lastError'];
}

export default function ChatPendingForm({ conversationId, requestId, form, lastError }: Props) {
    const { send, socketState } = useChatSocketContext();
    const [sending, setSending] = useState<'submit' | 'dismiss'>();
    const connected = socketState === 'open';
    // Keep the draft if the worker refuses the turn or the connection is lost.
    useEffect(() => { setSending(undefined); }, [lastError, connected]);

    return <div className={styles.pending}>
        <CardList label="Requested information">
            <ChatForm {...form} connected={connected} sending={sending}
                error={lastError?.code === 'form_reply_failed' ? lastError.message : undefined}
                onSubmit={value => {
                    setSending('submit');
                    send({ type: 'form_reply', conversationId, requestId, status: 'submitted', value });
                }}
                onDismiss={() => {
                    setSending('dismiss');
                    send({ type: 'form_reply', conversationId, requestId, status: 'dismissed' });
                }} />
        </CardList>
    </div>;
}
