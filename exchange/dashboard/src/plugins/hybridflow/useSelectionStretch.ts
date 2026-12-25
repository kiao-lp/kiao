import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { FlowNodeSpot } from './flowNodeSpot';
import { stretchSelection, type StretchCard, type StretchHandle } from './selectionStretch';
import type { LayoutMove } from './service/types';

interface Press {
    pointerId: number;
    cards: StretchCard[];
    handle: StretchHandle;
    start: FlowNodeSpot;
}

export function useSelectionStretch(
    cards: StretchCard[], point: (e: PointerEvent<HTMLElement>) => FlowNodeSpot,
    save: (moves: LayoutMove[]) => void,
) {
    const press = useRef<Press | null>(null);
    const [preview, setPreview] = useState<Map<string, FlowNodeSpot> | null>(null);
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
        const at = point(e);
        const spots = stretchSelection(p.cards, p.handle, at.x - p.start.x, at.y - p.start.y);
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
            press.current = { pointerId: e.pointerId, cards, handle, start: point(e) };
            e.currentTarget.setPointerCapture?.(e.pointerId);
        },
        onPointerMove: (e: PointerEvent<HTMLElement>) => update(e, false),
        onPointerUp: (e: PointerEvent<HTMLElement>) => update(e, true),
        onPointerCancel: cancel,
        onLostPointerCapture: cancel,
    });
    return { preview, handleProps };
}
