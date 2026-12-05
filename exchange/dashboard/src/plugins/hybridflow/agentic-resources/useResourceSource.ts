import { useCallback, useEffect, useRef, useState } from 'react';
import { message } from '@kiao-dashboard-core';
import type { ResourceClient } from './Client';
import { useDraftWriter } from '../useDraftWriter';

interface FileTarget {
    client: ResourceClient;
    name: string;
    path: string;
    revision?: string;
}

interface FileEdit {
    target: FileTarget;
    content: string;
}

export function useResourceSource(client: ResourceClient | null, name: string | undefined, path: string | undefined, onSaved: () => Promise<unknown>) {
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

    const { schedule, commit, flush: drain } = useDraftWriter<FileEdit>(async ({ target, content }) => {
        const saved = await target.client.writeResourceFile(target.name, { path: target.path, content, revision: target.revision });
        target.revision = saved.revision;
        saveFailed.current = false;
        setOpened(current => current?.target === target ? { ...current, saved: saved.content } : current);
        setSaveError(null);
        try {
            await onSaved();
        } catch (cause) {
            message.warning(`The file was saved. The resource list could not be refreshed. ${cause}`);
        }
    }, cause => {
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
        if (!client || !name || !path) return;
        try {
            const file = await client.resourceFile(name, path);
            if (read !== reads.current) return;
            setOpened({ target: { client, name, path, revision: file.revision }, content: file.content, saved: file.content, binary: !!file.binary });
        } catch (cause) {
            if (read === reads.current) setReadError(cause instanceof Error ? cause.message : String(cause));
        }
    }, [client, name, path, drain]);

    useEffect(() => {
        void reload();
        return () => { reads.current++; };
    }, [reload]);

    const file = opened?.target.client === client && opened?.target.name === name && opened?.target.path === path ? opened : null;
    const change = (content: string) => {
        if (!file) return;
        setOpened(current => current?.target === file.target ? { ...current, content } : current);
        schedule({ target: file.target, content });
    };
    const flush = useCallback(async () => await drain() && !saveFailed.current, [drain]);
    const retrySave = () => file && commit({ target: file.target, content: file.content });
    return { file, readError, saveError, change, retrySave, reload, flush };
}
