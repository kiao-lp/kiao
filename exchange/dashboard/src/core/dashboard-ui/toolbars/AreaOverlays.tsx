import type { ComponentType } from 'react';
import { usePluginCapabilities } from '../../extensibility/PluginList-ctx';
import { CENTER_BAR_ID, CENTER_2_BAR_ID } from './barsModel';

export const AREA_OVERLAY_CAPABILITY = 'layout.overlay';
export type OverlayArea = 'global' | typeof CENTER_BAR_ID | typeof CENTER_2_BAR_ID;
export type AreaOverlay = ComponentType<{ area: OverlayArea }>;

/** Overlay content follows area visibility and sizing, independently of the active tab. */
export function AreaOverlays({ area }: { area: OverlayArea }) {
    const overlays = usePluginCapabilities()[AREA_OVERLAY_CAPABILITY] as AreaOverlay[] | undefined;
    return overlays?.map((Overlay, index) => <Overlay key={index} area={area} />) ?? null;
}
