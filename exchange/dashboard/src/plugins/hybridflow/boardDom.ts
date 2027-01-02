/** Read drag targets from DOM attributes: Ant Design’s Dropdown composes a card’s ref only at mount. */

export const BOARD_ATTRIBUTE = 'data-board';

export const FLOW_NODE_ID_ATTRIBUTE = 'data-flow-node-id';

export const FLOW_NODE_AGENT_LABEL_ATTRIBUTE = 'data-flow-node-agent-label';

export const boardOf = (element: Element | null): HTMLElement | null =>
    element?.closest<HTMLElement>(`[${BOARD_ATTRIBUTE}]`) ?? null;
