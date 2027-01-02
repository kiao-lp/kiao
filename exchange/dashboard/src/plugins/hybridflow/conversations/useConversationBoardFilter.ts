import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { useGlobalViewState, useWorkerClient } from '@kiao-dashboard-core';
import { useVisibleBoard } from '../useVisibleBoard';
import { conversationIds } from '../boardOps';
import { isTask } from '../flowNodeType';
import { useHybridflow } from '../Hybridflow-ctx';

export function useConversationBoardFilter() {
    const [enabled, setEnabled] = useGlobalViewState('chatFilterByBoard', true);
    const { board, content, error: boardError, reloadBoard } = useHybridflow();
    const boardHandle = useVisibleBoard();
    const boardVisible = boardHandle !== null;
    const taskChats = useMemo(() => content && new Set(content.flowNodes
        .filter(node => isTask(node.type))
        .flatMap(conversationIds)), [content]);
    const boardChats = useMemo(() => new Set(board ? conversationIds(board) : []), [board]);

    const worker = useWorkerClient();
    const [links, setLinks] = useState<{ tasks: Set<string>; boards: Set<string> } | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, retry] = useReducer(n => n + 1, 0);
    const needAllLinks = !boardVisible || !enabled;
    useEffect(() => {
        setLinks(null);
        setFailed(false);
        if (!needAllLinks) return;
        const controller = new AbortController();
        const { signal } = controller;
        const watch = async () => {
            let since: number | undefined;
            while (!signal.aborted) {
                const snapshot = await worker.listTaskConversations(since, signal);
                if (signal.aborted) return;
                if (!snapshot) continue;
                setLinks({ tasks: new Set(snapshot.conversationIds), boards: new Set(snapshot.boardConversationIds) });
                if (snapshot.cursor === null) return;
                since = snapshot.cursor;
            }
        };
        void watch().catch(() => {
            if (!signal.aborted) {
                setLinks(null);
                setFailed(true);
            }
        });
        return () => controller.abort();
    }, [needAllLinks, worker, attempt]);

    const matches = useCallback((id: string) => {
        if (!enabled) return true;
        if (boardVisible) return boardChats.has(id) || !!taskChats?.has(id);
        return links !== null && !links.tasks.has(id) && !links.boards.has(id);
    }, [enabled, boardVisible, boardChats, taskChats, links]);
    const error = enabled && (boardVisible ? !taskChats && !!boardError : failed);
    const linkedTasks = needAllLinks ? links?.tasks ?? taskChats : taskChats;
    return {
        enabled, setEnabled, boardHandle, boardSlug: boardVisible ? board?.slug ?? boardHandle : null, matches, reloadBoard,
        defaults: enabled && boardVisible ? board?.aiDefaults : undefined,
        hasTask: (id: string) => linkedTasks?.has(id) ?? false,
        loading: enabled && !(boardVisible ? taskChats : links) && !error,
        error, retry: boardVisible ? reloadBoard : retry,
    };
}
