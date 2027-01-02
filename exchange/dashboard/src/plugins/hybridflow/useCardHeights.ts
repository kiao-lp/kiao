import React, { useEffect, useState } from 'react';
import { FLOW_NODE_ID_ATTRIBUTE } from './boardDom';

/** How tall the cards on the board canvas actually are, by flow node id. */
export const useCardHeights = (
    root: React.RefObject<HTMLElement | null>, flowNodeIds: string[],
) => {
    const [measurement, setMeasurement] = useState<{ key: string | null; heights: Map<string, number> }>(
        { key: null, heights: new Map() },
    );
    const key = flowNodeIds.join('\u0000');

    useEffect(() => {
        const box = root.current;
        if (!box) return undefined;
        const cards = Array.from(box.querySelectorAll<HTMLElement>(`[${FLOW_NODE_ID_ATTRIBUTE}]`));
        const read = () => {
            const heights = new Map<string, number>();
            for (const card of cards) {
                const id = card.getAttribute(FLOW_NODE_ID_ATTRIBUTE);
                if (id && card.offsetHeight > 0) heights.set(id, card.offsetHeight);
            }
            setMeasurement(held => {
                const same = held.key === key && held.heights.size === heights.size
                    && [...heights].every(([id, h]) => held.heights.get(id) === h);
                return same ? held : { key, heights };
            });
        };
        read();

        if (typeof ResizeObserver !== 'function') return undefined;
        const observer = new ResizeObserver(read);
        cards.forEach(card => observer.observe(card));
        return () => observer.disconnect();
    }, [root, key]);

    return { heights: measurement.heights, ready: measurement.key === key };
};
