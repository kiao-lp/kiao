import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { notification } from 'antd';
import debounce from 'lodash.debounce';
import { extractName } from 'kiao-worker';
import { useWorkerClient } from '../service/ui';
import { decideDiskChange } from './diskSync';
import { FileWriteQueue } from './FileWriteQueue';

/** Shared save debounce; see /exchange/dashboard/docs/solution-design/saving.md. */
const SAVE_DEBOUNCE_MS = 1000;
const POLL_INTERVAL_MS = 2000;

export interface DocumentCodec<T> {
    /** Throw if the text is not a valid document. */
    parse: (text: string) => T;
    serialize: (doc: T) => string;
    /** Optional three-way merge for a second writer on disjoint fields: `base` is last disk, `ours` editor, `theirs` current disk. Result is displayed and written back. */
    merge?: (base: T, ours: T, theirs: T) => T;
}

export interface DocumentFileSync<T> {
    doc: T | null;
    /** Source text as typed, without re-serialization. */
    text: string;
    loading: boolean;
    /** Serialize a structural edit, update text and schedule a write. */
    onDocChange: (doc: T) => void;
    /** Preserve typed text, re-parse and schedule a write. */
    onTextChange: (text: string) => void;
    checkNow: () => void;
    flush: () => void;
}

/** Autosave and follow an open file. Keeps unsaved edits on conflict unless the codec merges; mid-edit keeps the last valid document. */
export const useDocumentFileSync = <T>(path: string | undefined, codec: DocumentCodec<T>): DocumentFileSync<T> => {
    const client = useWorkerClient();
    const [state, setState] = useState<{ doc: T | null; text: string }>({ doc: null, text: '' });
    const [loading, setLoading] = useState(true);

    // Read the current codec without reloading for inline codec objects on every render.
    const codecRef = useRef(codec);
    codecRef.current = codec;

    // Last read or saved text and last-read mtime. Refs keep edits from re-arming the poll.
    const synced = useRef<{ text: string; at: number }>({ text: '', at: 0 });
    const local = useRef<string>('');
    // Reads must wait for writes, including a pending edit flushed when leaving another file.
    const writes = useMemo(() => new FileWriteQueue(), []);
    const updating = useRef(false);
    // Reopening the same path starts a new edit session.
    const file = useMemo(() => path ? { path } : null, [path]);
    const activeFile = useRef(file);
    activeFile.current = file;

    const tryParse = useCallback((text: string): T | null => {
        try {
            return codecRef.current.parse(text);
        } catch (err) {
            console.debug('Text does not parse as a document', err);
            return null;
        }
    }, []);

    // Depend on path, not FileDto: metadata refreshes must not reset caret and scroll.
    useEffect(() => {
        // Clear before reading: a failed load must not leave the previous document editable at this path.
        synced.current = { text: '', at: 0 };
        local.current = '';
        setState({ doc: null, text: '' });
        if (!path) {
            setLoading(false);
            return;
        }
        let cancelled = false;
        setLoading(true);
        (async () => {
            try {
                // Await flushed edits before reading a file, including one just reopened.
                await writes.pending;
                if (cancelled) return;
                // Read mtime first: a concurrent write can then only cause a redundant read, not hide new text.
                const meta = await client.getFileMetadata(path);
                // Missing files start empty; the first save creates them (e.g. sidecars).
                const text = meta ? await client.getFileText(path) : '';
                if (cancelled) return;
                synced.current = { text, at: meta?.lastModified ?? 0 };
                local.current = text;
                setState({ doc: tryParse(text), text });
            } catch (err) {
                if (!cancelled) console.error('Failed to read file', path, err);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [path, client, tryParse, writes]);

    /** Used by poll and pre-save checks; true only when a merge needs writing back. */
    const check = useCallback(async (target: string): Promise<boolean> => {
        try {
            if (updating.current) return false;
            const base = synced.current;
            const meta = await client.getFileMetadata(target);
            if (!meta || meta.lastModified === base.at) return false;
            const disk = await client.getFileText(target);
            // A completed write or another disk read can supersede this snapshot in flight.
            if (activeFile.current?.path !== target || updating.current || synced.current !== base) return false;
            const change = decideDiskChange(disk, local.current, synced.current.text);
            if (change !== 'conflict') {
                synced.current = { text: disk, at: meta.lastModified };
                if (change === 'reload') {
                    local.current = disk;
                    setState({ doc: tryParse(disk), text: disk });
                }
                return false;
            }
            // Conflicts require a merge codec and three parseable documents; otherwise keep local edits.
            let together: string | null = null;
            const merge = codecRef.current.merge;
            if (merge) {
                const base = tryParse(synced.current.text);
                const ours = tryParse(local.current);
                const theirs = tryParse(disk);
                if (base !== null && ours !== null && theirs !== null) {
                    try {
                        together = codecRef.current.serialize(merge(base, ours, theirs));
                    } catch (err) {
                        console.error('Failed to merge the file with the edits on screen', target, err);
                    }
                }
            }
            // Advance mtime even on conflict to avoid repeated warnings/merges. Keep the old base on failure.
            synced.current = { text: together === null ? synced.current.text : disk, at: meta.lastModified };
            if (together === null) {
                notification.warning({
                    key: `disk-conflict-${target}`,
                    message: `${extractName(target)} changed on disk`,
                    description: 'It has edits here that are not written yet, so it was left as it is.',
                    duration: 0,
                });
                return false;
            }
            local.current = together;
            setState({ doc: tryParse(together), text: together });
            return true;
        } catch (err) {
            console.debug('Disk check failed', target, err);
            return false;
        }
    }, [client, tryParse]);

    // The debounced writer must use the latest check callback.
    const checkRef = useRef(check);
    checkRef.current = check;

    const save = useMemo(
        () => debounce((target: { path: string }, text: string) => {
            const write = async () => {
                const here = () => activeFile.current === target;
                if (codecRef.current.merge && here()) await checkRef.current(target.path);
                const settled = here() ? local.current : text;
                updating.current = true;
                try {
                    await client.update(target.path, settled);
                    if (here()) synced.current = { ...synced.current, text: settled };
                } finally {
                    updating.current = false;
                }
            };
            void writes.enqueue(() => write().catch(err => console.error('Failed to save file', target.path, err)));
        }, SAVE_DEBOUNCE_MS),
        [client, writes],
    );
    const flush = useCallback(() => { save.flush(); }, [save]);

    // Flush to the original path when leaving; never drop the pending edit.
    useEffect(() => flush, [path, flush]);

    // Flush the last keystrokes when leaving the tab as well as the file.
    useEffect(() => {
        window.addEventListener('beforeunload', flush);
        return () => window.removeEventListener('beforeunload', flush);
    }, [flush]);

    const onDocChange = useCallback((doc: T) => {
        const text = codecRef.current.serialize(doc);
        local.current = text;
        setState({ doc, text });
        if (file) save(file, text);
    }, [file, save]);

    const onTextChange = useCallback((text: string) => {
        local.current = text;
        setState(prev => {
            let doc = prev.doc;
            // Keep the last valid document mid-edit; invalid source text is still saved as typed.
            try { doc = codecRef.current.parse(text); } catch { }
            return { doc, text };
        });
        if (file) save(file, text);
    }, [file, save]);

    const [nudge, setNudge] = useState(0);
    const checkNow = useCallback(() => setNudge(id => id + 1), []);

    useEffect(() => {
        if (!file || loading) return;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;

        const tock = async () => {
            if (!document.hidden && (await check(file.path)) && !stopped) save(file, local.current);
            if (!stopped) timer = setTimeout(tock, POLL_INTERVAL_MS);
        };

        timer = setTimeout(tock, nudge ? 0 : POLL_INTERVAL_MS);
        return () => { stopped = true; clearTimeout(timer); };
    }, [file, loading, check, save, nudge]);

    return { doc: state.doc, text: state.text, loading, onDocChange, onTextChange, checkNow, flush };
};
