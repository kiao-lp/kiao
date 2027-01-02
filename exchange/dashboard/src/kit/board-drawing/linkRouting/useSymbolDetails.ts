import { useLayoutEffect, useState, type RefObject } from 'react';
import { bounds, canvasPixel, type SymbolDetails } from './geometry';

/** Measure glyphs, captions and controls in unzoomed pixels relative to each card. */
function measure(card: HTMLElement): SymbolDetails | undefined {
    const wrap = card.querySelector('[data-link-symbol]');
    const mark = wrap?.querySelector('[data-link-glyph]');
    const label = card.querySelector('[data-link-label]');
    const box = card.getBoundingClientRect();
    if (!wrap || !mark || !box.width || !card.offsetWidth) return undefined;
    const zoom = box.width / card.offsetWidth;
    // Round off screen-transform noise when the card is dragged at a fractional zoom.
    const unzoom = (v: number) => canvasPixel(v / zoom);
    const local = (r: DOMRect) => ({
        x: unzoom(r.left - box.left - box.width / 2), y: unzoom(r.top - box.top),
        w: unzoom(r.width), h: unzoom(r.height),
    });
    const range = document.createRange();
    const corners = Array.from(label?.children ?? []).flatMap(child => {
        if (!child.textContent?.trim()) return [];
        range.selectNodeContents(child);
        return Array.from(range.getClientRects()).filter(r => r.width && r.height).flatMap(rect => {
            const r = local(rect);
            return [r, { x: r.x + r.w, y: r.y + r.h }];
        });
    });
    const controls = Array.from(wrap.querySelectorAll('button,[data-link-port]'), control => ({
        ...local(control.getBoundingClientRect()), connector: control.hasAttribute('data-link-port'),
    }));
    return { glyph: local(mark.getBoundingClientRect()), label: corners.length ? bounds(corners) : undefined, controls };
}

export function useSymbolDetails(root: RefObject<HTMLElement | null>, symbolIds: string) {
    const [details, setDetails] = useState(() => new Map<string, SymbolDetails>());
    useLayoutEffect(() => {
        if (!symbolIds || !root.current) return;
        const cards = Array.from(root.current.querySelectorAll<HTMLElement>('[data-flow-node]'))
            .filter(card => card.querySelector('[data-link-symbol]'));
        const read = () => {
            const next = new Map<string, SymbolDetails>();
            for (const card of cards) {
                const measurement = measure(card);
                if (measurement) next.set(card.dataset.flowNode!, measurement);
            }
            setDetails(previous => previous.size === next.size && Array.from(next).every(([id, value]) =>
                JSON.stringify(value) === JSON.stringify(previous.get(id))) ? previous : next);
        };
        read();
        const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : undefined;
        const changed = new MutationObserver(read);
        for (const card of cards) {
            resized?.observe(card);
            for (const part of card.querySelectorAll('[data-link-label] > *')) resized?.observe(part);
            changed.observe(card, { childList: true, characterData: true, subtree: true });
        }
        return () => { resized?.disconnect(); changed.disconnect(); };
    }, [root, symbolIds]);
    return details;
}
