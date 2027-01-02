import { useToolBars } from '@kiao-dashboard-core';
import { BOARD_TAB_ID } from './constants';
import { useHybridflow } from './Hybridflow-ctx';

export function useVisibleBoard() {
    const { board, handle } = useHybridflow();
    const bars = useToolBars();
    const bar = bars.placementOf(BOARD_TAB_ID);
    return handle && bar !== 'off' && bars.activeIn(bar) === BOARD_TAB_ID
        && ((bar !== 'left' && bar !== 'right') || bars.isSideOn(bar)) ? board?.id ?? handle : null;
}
