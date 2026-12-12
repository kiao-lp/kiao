import { useCallback, useEffect, useRef, useState } from 'react';
import { message, type FileSource } from '@kiao-dashboard-core';
import { useDraftWriter } from '../useDraftWriter';

interface FileTarget {
    client: FileSource;
    path: string;
    revision: string;
}

interface FileEdit {
    target: FileTarget;
    content: string;
}

async function readSource(client: FileSource, path: string) {
    const { response, revision } = await client.getFileSnapshot(path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.includes(0)) {
        try {
            const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
            return { content, binary: false, revision };
        } catch { /* A non-UTF-8 source can be browsed as a binary file. */ }
    }
    return { content: '', binary: true, revision };
}

export function useResourceSource(
    client: FileSource | null, path: string | undefined,
    onSaved: () => Promise<unknown>, saveInOrder: (save: () => Promise<void>) => Promise<void>,
) {
    const [opened, setOpened] = useState<{ target: FileTarget; content: string; saved: string; binary: boolean } | null>(null);
    const [readError, setReadError] = useState<string | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);
    const saveFailed = useRef(false);
    const reads = useRef(0);
    const mounted = useRef(false);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    const { schedule, commit, flush: drain } = useDraftWriter<FileEdit>(({ target, content }) => saveInOrder(async () => {
        target.revision = await target.client.updateFileIfMatch(target.path, content, target.revision);
        saveFailed.current = false;
        setOpened(current => current?.target === target ? { ...current, saved: content } : current);
        setSaveError(null);
        try {
            await onSaved();
        } catch (cause) {
            message.warning(`The file was saved. The resource list could not be refreshed. ${cause}`);
        }
    }), cause => {
        saveFailed.current = true;
        const detail = cause instanceof Error ? cause.message : String(cause);
        if (mounted.current) setSaveError(detail);
        else message.error(detail);
    });

    const reload = useCallback(async () => {
        const read = ++reads.current;
        setOpened(null);
        setReadError(null);
        await drain();
        if (read !== reads.current) return;
        saveFailed.current = false;
        setSaveError(null);
        if (!client || !path) return;
        try {
            const file = await readSource(client, path);
            if (read !== reads.current) return;
            setOpened({ target: { client, path, revision: file.revision }, content: file.content, saved: file.content, binary: file.binary });
        } catch (cause) {
            if (read === reads.current) setReadError(cause instanceof Error ? cause.message : String(cause));
        }
    }, [client, path, drain]);

    useEffect(() => {
        void reload();
        return () => { reads.current++; };
    }, [reload]);

    const file = opened?.target.client === client && opened?.target.path === path ? opened : null;
    const change = (content: string) => {
        if (!file) return;
        setOpened(current => current?.target === file.target ? { ...current, content } : current);
        schedule({ target: file.target, content });
    };
    const flush = useCallback(async () => await drain() && !saveFailed.current, [drain]);
    const retrySave = () => file && commit({ target: file.target, content: file.content });
    return { file, readError, saveError, change, retrySave, reload, flush };
}
