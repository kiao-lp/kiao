import { useLayoutEffect, useRef, useState } from 'react';
import type { LabelSize } from './labels';

/** SVG measurements ignore the board zoom and include the active theme's font. */
export function useLabelSizes(links: { label?: string }[]) {
    const layer = useRef<SVGGElement>(null);
    const [sizes, setSizes] = useState(() => new Map<string, LabelSize>());
    const labels = links.map(link => link.label).filter(Boolean).join('\n');
    useLayoutEffect(() => {
        if (!labels || !layer.current) return;
        const texts = Array.from(layer.current.querySelectorAll('text'));
        if (!texts.length) return;
        const measure = () => {
            const next = new Map<string, LabelSize>();
            for (const text of texts) {
                const box = text.getBBox?.();
                if (box?.width && box.height) next.set(text.textContent!, { w: box.width, h: box.height });
            }
            setSizes(previous => previous.size === next.size && Array.from(next).every(([key, { w, h }]) =>
                previous.get(key)?.w === w && previous.get(key)?.h === h) ? previous : next);
        };
        measure();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
        texts.forEach(text => observer?.observe(text));
        return () => observer?.disconnect();
    }, [labels]);
    return { layer, sizes };
}
