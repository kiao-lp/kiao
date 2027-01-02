import { useEffect, useRef, useState, type PointerEvent, type UIEvent } from 'react';
import type { FlowNodeSpot } from '@kiao-dashboard-kit/board-drawing';
import { boardOf } from './boardDom';
import { stretchSelection, type StretchCard, type StretchHandle } from './selectionStretch';
import type { LayoutMove } from './service/types';

interface Press {
    pointerId: number;
    cards: StretchCard[];
    handle: StretchHandle;
    startX: number;
    startY: number;
    zoom: number;
}

// Keep the visible area on the canvas while cards move inward. Release the extra
// space as the user scrolls back, so the frame stays put even after the save.
function visibleExtent(canvas: HTMLElement, zoom: number) {
    if (!canvas.scrollLeft && !canvas.scrollTop) return null;
    return {
        width: canvas.scrollLeft ? (canvas.scrollLeft + canvas.clientWidth) / zoom : 0,
        height: canvas.scrollTop ? (canvas.scrollTop + canvas.clientHeight) / zoom : 0,
        zoom,
    };
}

export function useSelectionStretch(
    cards: StretchCard[], zoom: number,
    save: (moves: LayoutMove[]) => void,
) {
    const press = useRef<Press | null>(null);
    const [preview, setPreview] = useState<Map<string, FlowNodeSpot> | null>(null);
    const [extent, setExtent] = useState<ReturnType<typeof visibleExtent>>(null);
    const cancel = () => {
        press.current = null;
        setPreview(null);
    };
    useEffect(() => {
        const escape = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || !press.current) return;
            e.preventDefault();
            e.stopPropagation();
            cancel();
        };
        window.addEventListener('keydown', escape, true);
        return () => window.removeEventListener('keydown', escape, true);
    }, []);

    function update(e: PointerEvent<HTMLElement>, commit: boolean) {
        const p = press.current;
        if (!p || p.pointerId !== e.pointerId) return;
        const spots = stretchSelection(p.cards, p.handle,
            (e.clientX - p.startX) / p.zoom, (e.clientY - p.startY) / p.zoom);
        if (!commit) { setPreview(spots); return; }
        cancel();
        const moves = p.cards.flatMap(c => {
            const spot = spots.get(c.id)!;
            return spot.x === c.x && spot.y === c.y ? [] : [{ id: c.id, ifMatch: c.revision, spot }];
        });
        if (moves.length) save(moves);
    }

    const handleProps = (handle: StretchHandle) => ({
        onPointerDown(e: PointerEvent<HTMLElement>) {
            if (e.button !== 0 || press.current) return;
            e.preventDefault();
            e.stopPropagation();
            press.current = { pointerId: e.pointerId, cards, handle, startX: e.clientX, startY: e.clientY, zoom };
            const canvas = boardOf(e.currentTarget);
            if (canvas) setExtent(visibleExtent(canvas, zoom));
            e.currentTarget.setPointerCapture?.(e.pointerId);
        },
        onPointerMove: (e: PointerEvent<HTMLElement>) => update(e, false),
        onPointerUp: (e: PointerEvent<HTMLElement>) => update(e, true),
        onPointerCancel: cancel,
        onLostPointerCapture: cancel,
    });
    const onScroll = (event: UIEvent<HTMLElement>) => {
        if (!extent) return;
        const next = visibleExtent(event.currentTarget, zoom);
        if (!next || zoom !== extent.zoom) setExtent(null);
        else if (next.width < extent.width || next.height < extent.height) {
            setExtent({ width: Math.min(extent.width, next.width), height: Math.min(extent.height, next.height), zoom });
        }
    };
    return { preview, handleProps, onScroll, extent: extent?.zoom === zoom ? extent : null };
}
