import { useEffect, useRef, useState } from 'react';
import type { FlowNodeSpot } from '@kiao-dashboard-kit/board-drawing';
import { useHybridflowClient } from './service';
import type { GeometryOverlap, LayoutSelection } from './service/types';

// Keep at most one read outstanding. During continuous motion the next read uses the latest
// positions. Cancellation also discards responses from a previous gesture or board.
export function useStretchOverlaps(handle: string, selection: LayoutSelection, preview: Map<string, FlowNodeSpot> | null) {
    const client = useHybridflowClient();
    const pending = useRef<typeof preview>(null);
    const active = useRef<AbortController | null>(null);
    const [overlaps, setOverlaps] = useState<GeometryOverlap[]>([]);
    useEffect(() => () => active.current?.abort(), []);
    useEffect(() => {
        pending.current = preview;
        if (!preview || !client) {
            active.current?.abort();
            active.current = null;
            setOverlaps([]);
            return;
        }
        if (active.current) return;
        const controller = new AbortController();
        active.current = controller;
        async function read() {
            try {
                while (pending.current && !controller.signal.aborted) {
                    const positions = pending.current;
                    pending.current = null;
                    const result = await client!.previewGeometry(handle, selection, Object.fromEntries(positions), controller.signal);
                    if (!controller.signal.aborted) setOverlaps(result.after.overlaps);
                }
            } catch {
                if (!controller.signal.aborted) setOverlaps([]);
            } finally {
                if (active.current === controller) active.current = null;
            }
        }
        void read();
    }, [client, handle, selection, preview]);
    return preview ? overlaps : [];
}
