import { useEffect, useRef, type RefObject } from 'react';
import { controlOnly, zoomAtPointer } from './scrollNavigation';

export const clampSurfaceZoom = (zoom: number) => Math.max(0.25, Math.min(2, zoom));

export const stepSurfaceZoom = (zoom: number, direction: -1 | 1, levels?: readonly number[]) => {
    if (levels) {
        const next = direction > 0 ? levels.find(level => level > zoom) : levels.findLast(level => level < zoom);
        return next ?? zoom;
    }
    return clampSurfaceZoom(Math.round((zoom + direction * 0.1) * 100) / 100);
};

export function useWheelZoom(
    ref: RefObject<HTMLDivElement | null>, zoom: number, onChange?: (zoom: number) => void,
    navigation?: { zoomLevels: readonly number[]; content: RefObject<HTMLDivElement | null> },
) {
    const current = useRef({ zoom, onChange, navigation });
    current.current = { zoom, onChange, navigation };

    // The host can attach its ref to a different element when switching views.
    useEffect(() => {
        const element = ref.current;
        if (!element || !current.current.onChange) return;

        const wheel = (event: WheelEvent) => {
            const { zoom, onChange, navigation } = current.current;
            const modified = navigation ? controlOnly(event) : event.ctrlKey || event.metaKey;
            if (!onChange || event.defaultPrevented || !modified || !event.deltaY) return;
            event.preventDefault();
            const next = stepSurfaceZoom(zoom, event.deltaY > 0 ? -1 : 1, navigation?.zoomLevels);
            if (next === zoom) return;
            current.current.zoom = next;
            const content = navigation?.content.current;
            if (content) zoomAtPointer(element, content, event, next / zoom, () => onChange(next));
            else onChange(next);
        };
        element.addEventListener('wheel', wheel, { passive: false });
        return () => element.removeEventListener('wheel', wheel);
    });
}
