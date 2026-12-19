import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import debounce from 'lodash.debounce';
import { WorkerError, type WorkerClient } from 'kiao-worker';
import { FileWriteQueue } from './FileWriteQueue';

/** A panel's JSON list loads on demand and stays editable during explicit reloads. */
export function useJsonListFile<T>(
    client: WorkerClient, path: string, read: (json: unknown) => T[], serialize: (items: T[]) => string,
) {
    const [items, setItems] = useState<T[]>([]);
    const held = useRef(items);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<'read' | 'write' | null>(null);
    const unsaved = useRef(false);
    const [readId, setReadId] = useState<number | null>(null);
    const ensureLoaded = useCallback(() => setReadId(id => id ?? 0), []);
    const reload = useCallback(() => setReadId(id => (id ?? 0) + 1), []);
    const writes = useMemo(() => new FileWriteQueue(), []);

    const save = useMemo(() => debounce((text: string) =>
        writes.enqueue(async () => {
            try {
                await client.update(path, text);
                unsaved.current = false;
                setError(null);
            } catch (cause) {
                unsaved.current = true;
                setError('write');
                console.error('Failed to save', path, cause);
            }
        }), 800), [client, path, writes]);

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
            // Retrying a failed save must keep the local list until it reaches disk.
            if (unsaved.current) save(serialize(held.current));
            save.flush();
            await writes.pending;
            if (unsaved.current || cancelled) {
                if (!cancelled) setLoading(false);
                return;
            }
            let json: unknown = [];
            try {
                json = JSON.parse(await client.getFileText(path));
            } catch (cause) {
                if (!(cause instanceof WorkerError && cause.response.status === 404)) json = null;
            }
            if (cancelled) return;
            if (held.current === beforeRead) {
                setError(Array.isArray(json) ? null : 'read');
                if (Array.isArray(json)) {
                    held.current = read(json);
                    setItems(held.current);
                }
            }
            setLoading(false);
        };
        void load();
        return () => { cancelled = true; };
    }, [client, path, read, readId, save, serialize, writes]);

    const write = useCallback((next: T[]) => {
        held.current = next;
        setItems(next);
        save(serialize(next));
    }, [save, serialize]);

    return { items, held, write, loading, error, readId, ensureLoaded, reload };
}
