import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { useGlobalViewState, useWorkerClient } from '@kiao-dashboard-core';
import { useVisibleBoard } from '../useVisibleBoard';
import { taskConversationIds } from '../boardOps';
import { isTask } from '../flowNodeType';
import { useHybridflow } from '../Hybridflow-ctx';

export function useConversationBoardFilter() {
    const [enabled, setEnabled] = useGlobalViewState('chatFilterByBoard', true);
    const { board, content, error: boardError, reloadBoard } = useHybridflow();
    const boardHandle = useVisibleBoard();
    const boardVisible = boardHandle !== null;
    const boardChats = useMemo(() => content && new Set(content.flowNodes
        .filter(node => isTask(node.type))
        .flatMap(taskConversationIds)), [content]);

    const worker = useWorkerClient();
    const [allTaskChats, setAllTaskChats] = useState<Set<string> | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, retry] = useReducer(n => n + 1, 0);
    const needAllTaskChats = !boardVisible || !enabled;
    useEffect(() => {
        setAllTaskChats(null);
        setFailed(false);
        if (!needAllTaskChats) return;
        const controller = new AbortController();
        const { signal } = controller;
        const watch = async () => {
            let since: number | undefined;
            while (!signal.aborted) {
                const snapshot = await worker.listTaskConversations(since, signal);
                if (signal.aborted) return;
                if (!snapshot) continue;
                setAllTaskChats(new Set(snapshot.conversationIds));
                if (snapshot.cursor === null) return;
                since = snapshot.cursor;
            }
        };
        void watch().catch(() => {
            if (!signal.aborted) {
                setAllTaskChats(null);
                setFailed(true);
            }
        });
        return () => controller.abort();
    }, [needAllTaskChats, worker, attempt]);

    const matches = useCallback((id: string) => {
        if (!enabled) return true;
        if (boardVisible) return boardChats?.has(id) ?? false;
        return allTaskChats !== null && !allTaskChats.has(id);
    }, [enabled, boardVisible, boardChats, allTaskChats]);
    const error = enabled && (boardVisible ? !boardChats && !!boardError : failed);
    const linkedChats = needAllTaskChats ? allTaskChats ?? boardChats : boardChats;
    return {
        enabled, setEnabled, boardHandle, boardSlug: boardVisible ? board?.slug ?? boardHandle : null, matches, reloadBoard,
        hasTask: (id: string) => linkedChats?.has(id) ?? false,
        loading: enabled && !(boardVisible ? boardChats : allTaskChats) && !error,
        error, retry: boardVisible ? reloadBoard : retry,
    };
}
