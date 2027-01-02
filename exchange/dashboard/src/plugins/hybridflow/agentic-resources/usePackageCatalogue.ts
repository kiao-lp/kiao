import { useCallback, useEffect, useRef, useState } from 'react';
import { useResourceClient } from './Client-ctx';
import type { AgenticResourceDto } from './types';

export function usePackageCatalogue(enabled: boolean) {
    const client = useResourceClient();
    const [resources, setResources] = useState<AgenticResourceDto[] | null>(null);
    const [reading, setReading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const latestRead = useRef(0);
    const reload = useCallback(async () => {
        if (!client) return;
        const read = ++latestRead.current;
        setReading(true);
        try {
            const list = await client.agenticResources();
            if (read === latestRead.current) {
                setResources(list);
                setError(null);
            }
        } catch (cause) {
            if (read === latestRead.current) setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
            if (read === latestRead.current) setReading(false);
        }
    }, [client]);
    useEffect(() => {
        if (enabled) void reload();
    }, [enabled, reload]);

    const update = useCallback((resource: AgenticResourceDto) => {
        setResources(current => current?.map(entry => entry.name === resource.name ? resource : entry) ?? null);
    }, []);
    return { resources, reading, error, reload, update };
}
