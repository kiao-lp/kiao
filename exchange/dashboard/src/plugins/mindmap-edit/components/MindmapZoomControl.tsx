import { ZoomControl } from '@kiao-dashboard-core';
import { useMindmapStateContext } from '../state';

export const MindmapZoomControl = () => {
    const { zoom, setZoom } = useMindmapStateContext();
    return <ZoomControl className="mindmap-toolbar-zoom" zoom={zoom} onZoomChange={setZoom} />;
};
