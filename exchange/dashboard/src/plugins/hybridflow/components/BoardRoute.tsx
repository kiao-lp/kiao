import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useAppRoute, usePageNavigationKey, useToolBars, message } from '@kiao-dashboard-core';
import { boardUrl, handleOf, revealTaskEditor, TASKS_PREFIX, useLinkedTaskId } from '../boardRoute';
import { FLOW_NODE_TAB_ID } from '../constants';
import { isTask } from '../flowNodeType';
import { useHybridflow } from '../Hybridflow-ctx';
import { HybridflowError, useHybridflowClient } from '../service';

type BoardLookup = { key: string; handle: string } | { key: string; error: string };

/** Board and task links use the same panel and the same board subscription. */
export const BoardRoute = () => {
    const route = useAppRoute();
    const { pathname, search, hash, state } = useLocation();
    const key = usePageNavigationKey();
    const navigate = useNavigate();
    const action = useNavigationType();
    const taskRoute = route?.route.prefix === TASKS_PREFIX;
    const taskId = useLinkedTaskId();
    const boardHint = taskRoute
        ? new URLSearchParams(search).get('board')?.trim() || null
        : handleOf(route?.rest ?? '');

    const { board, handle, content, selected, openBoard, closeBoard, selectFromRoute } = useHybridflow();
    const client = useHybridflowClient();
    const bars = useToolBars();
    const candidate = taskId ? content?.flowNodes.find(node => node.id === taskId) : undefined;
    const localHandle = candidate ? board?.id ?? null : null;
    const [lookup, setLookup] = useState<BoardLookup | null>(null);

    useEffect(() => {
        if (!taskId || boardHint || localHandle || !client) return;
        const controller = new AbortController();
        void client.flowNodeBoard(taskId, controller.signal).then(
            found => {
                if (!controller.signal.aborted) setLookup({ key, handle: found.id });
            },
            cause => {
                if (controller.signal.aborted) return;
                const error = cause instanceof HybridflowError && cause.gone
                    ? 'There is no task at this address.' : 'The board for this task could not be found.';
                setLookup({ key, error });
            },
        );
        return () => controller.abort();
    }, [taskId, boardHint, localHandle, client, key]);

    const resolved = lookup?.key === key ? lookup : null;
    const target = boardHint ?? localHandle ?? (resolved && 'handle' in resolved ? resolved.handle : null);
    const lookupError = !taskId ? 'There is no task at this address.'
        : resolved && 'error' in resolved ? resolved.error : null;

    const routedBoard = useRef<{ key: string; id: string; slug: string }>(undefined);
    const loaded = !!target && !!board && !!content && (board.id === target || board.slug === target
        || (routedBoard.current?.key === key && routedBoard.current.id === board.id));
    useEffect(() => {
        if (!target) {
            if (!taskRoute && handle) closeBoard();
            return;
        }
        if (!loaded || !board) {
            openBoard(target);
            return;
        }
        // A rename updates the same board already bound to this location.
        const previous = routedBoard.current;
        routedBoard.current = { key, id: board.id, slug: board.slug };
        if (previous?.key !== key || previous.id !== board.id || previous.slug === board.slug) return;
        if (!taskRoute) {
            navigate({ pathname: boardUrl(board.slug), search, hash }, { replace: true, state });
        } else if (boardHint === previous.slug) {
            const params = new URLSearchParams(search);
            params.set('board', board.slug);
            navigate({ pathname, search: params.toString(), hash }, { replace: true, state });
        }
    }, [target, taskRoute, handle, loaded, board, key, boardHint, pathname, search, hash, state, openBoard, closeBoard, navigate]);

    const title = !target && !taskRoute ? 'Boards' : loaded && board?.name;
    useEffect(() => {
        if (title) document.title = title;
    }, [title]);

    const handled = useRef<{ key: string; taskId: string | null; boardHint: string | null }>(undefined);
    useEffect(() => {
        if (!taskRoute) {
            if (handled.current?.taskId && handled.current.taskId === selected) selectFromRoute(null);
            handled.current = undefined;
            return;
        }
        const previous = handled.current;
        if (previous?.key === key) return;
        if (!lookupError && (!loaded || !bars.tabs.some(tab => tab.id === FLOW_NODE_TAB_ID))) return;

        handled.current = { key, taskId, boardHint };
        const problem = lookupError ?? (candidate?.archived ? 'This task is archived.'
            : candidate && (isTask(candidate.type) || candidate.type === 'system-script') ? null : 'There is no task at this address.');
        if (problem) {
            if (selected) selectFromRoute(null);
            void message.warning(problem);
            return;
        }
        if (selected !== taskId) selectFromRoute(taskId);
        else if (action === 'REPLACE' && previous?.taskId === taskId && previous.boardHint !== boardHint) return;
        revealTaskEditor(bars);
    }, [key, action, taskRoute, taskId, boardHint, loaded, lookupError, candidate, selected, selectFromRoute, bars]);

    return null;
};
