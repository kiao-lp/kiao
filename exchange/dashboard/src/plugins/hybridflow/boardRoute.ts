import type { useToolBars } from '@kiao-dashboard-core';
import { BOARD_TAB_ID, FLOW_NODE_TAB_ID } from './constants';

export { HYBRIDFLOW_BOARDS as BOARDS_PREFIX, hybridflowLinkOf as boardUrl } from 'kiao-worker/utils';

export const revealNodeEditor = (bars: ReturnType<typeof useToolBars>) => {
    const boardBar = bars.placementOf(BOARD_TAB_ID);
    const nodeBar = bars.placementOf(FLOW_NODE_TAB_ID);
    const boardArea = boardBar === 'off' ? 'center' : boardBar;
    const nodeArea = nodeBar === 'off' ? 'right' : nodeBar;
    // Only one tab in an area can be visible. Keep the Board where the user placed it.
    if (boardArea === nodeArea) {
        const side = boardArea === 'right' ? 'left' : 'right';
        bars.place(FLOW_NODE_TAB_ID, side);
        bars.activate(side, FLOW_NODE_TAB_ID);
    } else if (nodeBar === 'off' || bars.activeIn(nodeBar) !== FLOW_NODE_TAB_ID
        || ((nodeBar === 'left' || nodeBar === 'right') && !bars.isSideOn(nodeBar))) {
        bars.showTab(FLOW_NODE_TAB_ID);
    }
};

/** Default store folder for images pasted into board notes. */
export const boardFolder = (handle: string): string => `boards/${handle}`;
