import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Holds preview scroll position across re-layout by anchoring to a block, not an offset. */

/** Rendered block and its offset from the pane top. */
export interface PreviewAnchor {
    element: Element;
    offset: number;
}

// Blocks are the children of the container's last child; the other child is the copy-HTML button.
const blocksOf = (pane: HTMLElement): Element[] => {
    const container = pane.querySelector('.configured-markdown-container');
    const rendered = container?.lastElementChild;
    return rendered ? [...rendered.children] : [];
};

/** First block past the pane top. Binary search: called on every scroll event. */
export const anchorAtTop = (pane: HTMLElement): PreviewAnchor | null => {
    const blocks = blocksOf(pane);
    const top = pane.getBoundingClientRect().top;

    let low = 0;
    let high = blocks.length - 1;
    let found: Element | null = null;
    while (low <= high) {
        const middle = (low + high) >> 1;
        if (blocks[middle].getBoundingClientRect().bottom > top) {
            found = blocks[middle];
            high = middle - 1;
        } else {
            low = middle + 1;
        }
    }
    return found ? { element: found, offset: found.getBoundingClientRect().top - top } : null;
};

/** Scroll so the anchored block returns to its offset. A disconnected block leaves the pane unchanged. */
export const restoreAnchor = (pane: HTMLElement, anchor: PreviewAnchor): void => {
    if (!anchor.element.isConnected) return;
    const drift = anchor.element.getBoundingClientRect().top - pane.getBoundingClientRect().top - anchor.offset;
    if (Math.abs(drift) >= 1) pane.scrollTop += drift;
};
export const MARKDOWN_PREVIEW_ZOOM_LEVELS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

/** Returns a scroll handler that keeps the reading position across preview zoom changes. */
export const usePreviewZoomAnchor = (preview: RefObject<HTMLElement | null>, zoom: number) => {
    const readAt = useRef<PreviewAnchor | null>(null);
    const previousZoom = useRef(zoom);
    useLayoutEffect(() => {
        const pane = preview.current;
        if (!pane || previousZoom.current === zoom) return;
        previousZoom.current = zoom;
        if (readAt.current) restoreAnchor(pane, readAt.current);
    }, [preview, zoom]);
    return () => {
        const pane = preview.current;
        if (pane) readAt.current = anchorAtTop(pane);
    };
};
