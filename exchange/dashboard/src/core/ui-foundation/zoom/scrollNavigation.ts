import { flushSync } from 'react-dom';

export const controlOnly = (event: MouseEvent) =>
    event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;

/** Measure the same content point on both sides of the layout change. The scroller clamps each axis. */
export function zoomAtPointer(
    surface: HTMLElement, content: HTMLElement, event: WheelEvent, ratio: number, changeZoom: () => void,
) {
    const before = content.getBoundingClientRect();
    const x = (event.clientX - before.left) * ratio;
    const y = (event.clientY - before.top) * ratio;
    flushSync(changeZoom);
    const after = content.getBoundingClientRect();
    surface.scrollLeft += after.left + x - event.clientX;
    surface.scrollTop += after.top + y - event.clientY;
}

const DRAG_THRESHOLD = 4;

export function enableControlDragPan(surface: HTMLElement) {
    let pan: { pointerId: number; target: Element; x: number; y: number; moved: boolean } | null = null;
    let suppressClick = false;
    const listeners = new AbortController();
    const capture = { capture: true, signal: listeners.signal };

    const stop = () => {
        if (pan?.target.hasPointerCapture?.(pan.pointerId)) pan.target.releasePointerCapture(pan.pointerId);
        pan = null;
        surface.removeAttribute('data-zoom-surface-panning');
    };

    surface.addEventListener('pointerdown', event => {
        suppressClick = false;
        if (event.defaultPrevented || event.pointerType !== 'mouse' || event.button !== 0
            || !controlOnly(event) || !(event.target instanceof Element)) return;
        event.stopPropagation();
        // Capturing on the pressed control preserves its ordinary Ctrl-click when the mouse stays still.
        event.target.setPointerCapture?.(event.pointerId);
        pan = { pointerId: event.pointerId, target: event.target, x: event.clientX, y: event.clientY, moved: false };
    }, capture);

    const move = (event: PointerEvent) => {
        if (!pan || event.pointerId !== pan.pointerId) return;
        event.stopPropagation();
        const dx = event.clientX - pan.x;
        const dy = event.clientY - pan.y;
        if (!pan.moved) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_THRESHOLD) return;
            pan.moved = true;
            surface.setAttribute('data-zoom-surface-panning', '');
        }
        surface.scrollLeft -= dx;
        surface.scrollTop -= dy;
        pan.x = event.clientX;
        pan.y = event.clientY;
    };
    surface.addEventListener('pointermove', move, capture);
    surface.addEventListener('pointerup', event => {
        if (!pan || event.pointerId !== pan.pointerId) return;
        move(event);
        suppressClick = pan.moved;
        stop();
    }, capture);
    const cancel = (event: PointerEvent) => {
        if (event.pointerId === pan?.pointerId) stop();
    };
    surface.addEventListener('pointercancel', cancel, capture);
    surface.ownerDocument.addEventListener('lostpointercapture', cancel, capture);
    surface.ownerDocument.defaultView?.addEventListener('blur', stop, { signal: listeners.signal });

    const preventNativeDrag = (event: Event) => {
        if (pan) event.preventDefault();
    };
    surface.addEventListener('dragstart', preventNativeDrag, capture);
    surface.addEventListener('selectstart', preventNativeDrag, capture);
    surface.addEventListener('click', event => {
        // Keyboard activation has no click count.
        if (!suppressClick || event.detail === 0) return;
        suppressClick = false;
        event.preventDefault();
        event.stopPropagation();
    }, capture);

    return () => {
        listeners.abort();
        stop();
    };
}
