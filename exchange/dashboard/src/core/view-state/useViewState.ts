import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { useFileBrowsingPersistenceContext } from 'src/core/files/core/FileBrowsingPersistence-ctx';
import { useViewStateStore } from './ViewState-ctx';
import { readScope, readValue, type ViewStateScope } from './viewStateModel';

/** A patch, or a function producing one from the current scope. */
export type ScopeUpdater<T> = Partial<T> | ((prev: T) => Partial<T>);

function useScopedViewState<T extends object>(
    section: 'files' | 'folders', path: string, key: string, defaults: T,
): [T, (updater: ScopeUpdater<T>) => void] {
    const store = useViewStateStore(section === 'files' && !path);
    const defaultsRef = useRef(defaults);
    const getEntry = useCallback(() => store.getSnapshot()[section][path], [store, section, path]);
    const entry = useSyncExternalStore(store.subscribe, getEntry);
    const state = useMemo(() => readScope(entry, key, defaultsRef.current), [entry, key]);

    const update = useCallback((updater: ScopeUpdater<T>) => {
        const previous = readScope(getEntry(), key, defaultsRef.current);
        const patch = typeof updater === 'function' ? updater(previous) : updater;
        const value = { ...previous, ...patch } as ViewStateScope;
        if (section === 'files') store.setFileScope(path, key, value);
        else store.setFolderScope(path, key, value);
    }, [getEntry, store, section, path, key]);

    return [state, update];
}

/** Remember one plugin's settings for the open file in the active screen configuration. */
export function useFileViewState<T extends object>(scopeKey: string, defaults: T) {
    const { currentFile } = useFileBrowsingPersistenceContext();
    return useScopedViewState('files', currentFile?.path ?? '', scopeKey, defaults);
}

/** The reading size shared by the source views of the open file. */
export function useFileCodeZoom() {
    const [{ zoom }, setView] = useFileViewState('code', { zoom: 1 });
    const onZoomChange = useCallback((zoom: number) => setView({ zoom }), [setView]);
    return { zoom, onZoomChange };
}

export function useFolderViewState<T extends object>(folderPath: string, scopeKey: string, defaults: T) {
    return useScopedViewState('folders', folderPath, scopeKey, defaults);
}

/** An app-wide preference for the current screen size, with the same updater contract as useState. */
export const useGlobalViewState = <T>(key: string, fallback: T): [T, (next: T | ((prev: T) => T)) => void] => {
    const store = useViewStateStore();
    const fallbackRef = useRef(fallback);
    const getValue = useCallback(() => readValue(store.getSnapshot().global, key, fallbackRef.current), [store, key]);
    const value = useSyncExternalStore(store.subscribe, getValue);
    const update = useCallback((next: T | ((prev: T) => T)) => {
        store.setGlobal(key, typeof next === 'function' ? (next as (prev: T) => T)(getValue()) : next);
    }, [store, key, getValue]);
    return [value, update];
};
