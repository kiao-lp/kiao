import { READING_ZOOM_LEVELS, ZoomControl } from './ZoomControl';
import { MAX_ZOOM, MIN_ZOOM, useZoomTargetOptional } from './ZoomTarget-ctx';

const levels = READING_ZOOM_LEVELS.filter(level => level >= MIN_ZOOM && level <= MAX_ZOOM);

/** Adjusts the selected element from the first central area's tab strip. */
export function SelectedElementZoom() {
    const target = useZoomTargetOptional();
    if (!target?.element) return null;

    return <ZoomControl label="Zoom the selected element" zoom={target.factor}
        onZoomChange={target.setFactor} zoomLevels={levels} />;
}
