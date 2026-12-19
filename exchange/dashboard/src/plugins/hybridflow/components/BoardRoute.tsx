import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { usePageNavigationKey, useToolBars, message } from '@kiao-dashboard-core';
import { parseHybridflowLink } from 'kiao-worker/utils';
import { boardUrl, BOARDS_PREFIX, revealNodeEditor } from '../boardRoute';
import { FLOW_NODE_TAB_ID } from '../constants';
import { useHybridflow } from '../Hybridflow-ctx';

/** Keep one board subscription while the browser moves between nodes. */
export const BoardRoute = () => {
    const { pathname, search, hash, state } = useLocation();
    const key = usePageNavigationKey();
    const navigate = useNavigate();
    const path = pathname.replace(/\/$/, '');
    const link = parseHybridflowLink(path);
    const target = link?.board;
    const nodeId = link?.flowNodeId;
    const { board, handle, content, selected, openBoard, closeBoard, selectFromRoute } = useHybridflow();
    const bars = useToolBars();
    const bound = useRef<{ key: string; id: string }>(undefined);
    const handled = useRef<string>(undefined);

    useEffect(() => {
        if (!target) {
            if (handle) closeBoard();
            document.title = 'Boards';
            if (path !== BOARDS_PREFIX && handled.current !== key) {
                void message.warning('This Hybridflow link is invalid. Choose a board from the list.');
            }
            handled.current = key;
            return;
        }
        // A rename changes the slug of the board already bound to this visit.
        if (!board || !content || (target !== board.id && target !== board.slug
            && !(bound.current?.key === key && bound.current.id === board.id))) {
            openBoard(target);
            return;
        }
        bound.current = { key, id: board.id };
        document.title = board.name;
        if (target !== board.slug) {
            navigate({ pathname: boardUrl(board.slug, nodeId), search, hash }, {
                replace: true, state: { ...state, dashboardPageKey: key },
            });
        }
        if (handled.current === key) return;
        if (nodeId && !bars.tabs.some(tab => tab.id === FLOW_NODE_TAB_ID)) return;
        handled.current = key;
        const node = nodeId && content.flowNodes.find(item => item.id === nodeId);
        if (!node || node.archived) {
            if (selected) selectFromRoute(null);
            if (nodeId) void message.warning(node ? 'This flow node is archived.' : 'This board has no flow node at this address.');
            return;
        }
        if (selected !== node.id) selectFromRoute(node.id);
        revealNodeEditor(bars);
    }, [target, nodeId, handle, board, content, key, path, search, hash, state, selected,
        openBoard, closeBoard, selectFromRoute, navigate, bars]);

    return null;
};
