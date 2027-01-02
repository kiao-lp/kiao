import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { enableControlDragPan } from './scrollNavigation';
import { useWheelZoom } from './surfaceZoom';

type ZoomSurfaceProps = React.ComponentPropsWithoutRef<'div'> & {
    zoom: number;
    /** Receives zoom changes from wheel gestures on this surface. */
    onZoomChange?: (zoom: number) => void;
    /** When this surface owns scrolling, Ctrl+wheel zooms through ascending presets at the pointer and Ctrl+drag pans. */
    navigation?: { zoomLevels: readonly number[] };
    /** Logical dimensions for content positioned outside normal flow. */
    contentSize?: { width: number; height: number };
    contentClassName?: string;
    /** Screen-sized controls or overlays in the outer surface's coordinate space. */
    overlay?: React.ReactNode;
};

export const ZoomSurface = forwardRef<HTMLDivElement, ZoomSurfaceProps>(({
    zoom, onZoomChange, navigation, contentSize, contentClassName, children, overlay, ...props
}, ref) => {
    const surface = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);
    useImperativeHandle(ref, () => surface.current!, []);
    useWheelZoom(surface, zoom, onZoomChange, navigation && { ...navigation, content });
    const pannable = !!navigation;
    useEffect(() => {
        if (pannable && surface.current) return enableControlDragPan(surface.current);
    }, [pannable]);

    return (
        <div {...props} ref={surface}>
            <div ref={content} className={contentClassName} style={{ position: 'relative', ...contentSize, zoom }}>
                {children}
            </div>
            {overlay}
        </div>
    );
});

ZoomSurface.displayName = 'ZoomSurface';
