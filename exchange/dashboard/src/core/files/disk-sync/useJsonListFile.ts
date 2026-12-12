import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import debounce from 'lodash.debounce';
import type { WorkerClient } from 'kiao-worker';
import { FileWriteQueue } from './FileWriteQueue';

/** A panel's JSON list loads on demand and stays editable during explicit reloads. */
export function useJsonListFile<T>(
    client: WorkerClient, path: string, read: (json: unknown) => T[], serialize: (items: T[]) => string,
) {
    const [items, setItems] = useState<T[]>([]);
    const held = useRef(items);
    const [loading, setLoading] = useState(true);
    const [readId, setReadId] = useState<number | null>(null);
    const ensureLoaded = useCallback(() => setReadId(id => id ?? 0), []);
    const reload = useCallback(() => setReadId(id => (id ?? 0) + 1), []);
    const writes = useMemo(() => new FileWriteQueue(), []);

    const save = useMemo(() => debounce((text: string) =>
        writes.enqueue(() => client.update(path, text)
            .catch(error => console.error('Failed to save', path, error))), 800), [client, path, writes]);

    useEffect(() => {
        const flush = () => { save.flush(); };
        window.addEventListener('beforeunload', flush);
        return () => { window.removeEventListener('beforeunload', flush); flush(); };
    }, [save]);

    useEffect(() => {
        if (readId === null) return;
        const beforeRead = held.current;
        let cancelled = false;
        setLoading(true);
        const load = async () => {
            save.flush();
            await writes.pending;
            let json: unknown = null;
            try {
                json = JSON.parse(await client.getFileText(path));
            } catch {
                // A missing or malformed file loads as an empty list.
            }
            if (cancelled) return;
            if (held.current === beforeRead) {
                held.current = read(json);
                setItems(held.current);
            }
            setLoading(false);
        };
        void load();
        return () => { cancelled = true; };
    }, [client, path, read, readId, save, writes]);

    const write = useCallback((next: T[]) => {
        held.current = next;
        setItems(next);
        save(serialize(next));
    }, [save, serialize]);

    return { items, held, write, loading, readId, ensureLoaded, reload };
}
