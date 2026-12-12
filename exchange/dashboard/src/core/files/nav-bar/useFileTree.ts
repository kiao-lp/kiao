import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { FileDto } from 'src/core/files/service';
import type { FileSource } from '../service/workerClient';
import { useWorkerClient } from 'src/core/files/service/ui';
import { useGlobalViewState } from 'src/core/view-state';
import { useFileBrowsingPersistenceContext } from '../core/FileBrowsingPersistence-ctx';
import { useCurrentFolderListing, useStoreRevision } from '../core/CurrentFileList-ctx';
import { useNavTreeStore, type TreeCache } from './NavTreeStore-ctx';
import { FileTreeRow, ROOT, buildRows, folderChain, foldersToLoad, listingFor, withListing } from './fileTreeModel';

const sameListing = (a: FileDto[] | undefined, b: FileDto[]) => JSON.stringify(a) === JSON.stringify(b);

export interface FileTreeApi {
    rows: FileTreeRow[];
    /** Toggles a branch and moves git focus to it. Reopening reloads its listing. */
    toggle: (path: string) => void;
    /** Opens all ancestors of `folder`. */
    expandTo: (folder: string) => void;
    /** True while an expanded row has no listing yet. */
    settling: boolean;
}

type Expansion = { expanded: string[] };
interface DirectoryTreeOptions {
    client: Pick<FileSource, 'listFiles'>;
    cache: TreeCache;
    expansion: [Expansion, Dispatch<SetStateAction<Expansion>>];
    revision: number;
    /** The DCMS browser supplies this listing from its own request. */
    suppliedFolder?: string;
}

export function useDirectoryTree({ client, cache: { children, setChildren, inFlight },
    expansion: [navTree, setNavTree], revision, suppliedFolder }: DirectoryTreeOptions) {
    const [errors, setErrors] = useState<Record<string, string>>({});

    const expanded = useMemo(() => new Set(navTree.expanded), [navTree.expanded]);
    const rows = useMemo(() => buildRows(children, expanded), [children, expanded]);

    // Prevents duplicate in-flight requests per folder.
    const load = useCallback((folder: string, refresh = false) => {
        if (!refresh && inFlight.current.has(folder)) return;
        const request = Symbol(folder);
        inFlight.current.set(folder, request);
        client.listFiles(folder)
            .then(entries => {
                if (inFlight.current.get(folder) !== request) return;
                setChildren(prev => sameListing(listingFor(prev, folder), entries) ? prev : withListing(prev, folder, entries));
                setErrors(prev => {
                    if (!Object.hasOwn(prev, folder)) return prev;
                    const next = { ...prev };
                    delete next[folder];
                    return next;
                });
            })
            .catch(error => {
                if (inFlight.current.get(folder) !== request) return;
                setErrors(prev => ({ ...prev, [folder]: error instanceof Error ? error.message : String(error) }));
                console.error('Navigation tree: failed to list', folder, error);
                // Cache as empty so a missing folder is not retried on every render.
                setChildren(prev => (listingFor(prev, folder) ? prev : { ...prev, [folder]: [] }));
            })
            .finally(() => { if (inFlight.current.get(folder) === request) inFlight.current.delete(folder); });
    }, [client, setChildren, inFlight]);

    const unread = useMemo(() => foldersToLoad(rows, children), [rows, children]);

    // The browsed folder is excluded; its listing comes from the browser below.
    const pending = useMemo(() => unread.filter(folder => folder !== suppliedFolder), [unread, suppliedFolder]);

    useEffect(() => { pending.forEach(folder => load(folder)); }, [pending, load]);

    // Re-reads loaded expanded rows on mount and on store change, once per revision.
    // Covers changes outside the browsed folder.
    const refreshed = useRef(-1);
    useEffect(() => {
        if (refreshed.current === revision) return;
        const refreshing = refreshed.current !== -1;
        refreshed.current = revision;
        rows.filter(row => row.expanded && (refreshing || listingFor(children, row.path)) && row.path !== suppliedFolder)
            .forEach(row => load(row.path, refreshing));
    }, [revision, rows, children, suppliedFolder, load]);

    const expandTo = useCallback((folder: string) => {
        setNavTree(prev => {
            const missing = folderChain(folder).filter(chained => !prev.expanded.includes(chained));
            return missing.length === 0 ? prev : { ...prev, expanded: [...prev.expanded, ...missing] };
        });
    }, [setNavTree]);

    const toggle = useCallback((path: string) => {
        const collapsing = expanded.has(path);
        setNavTree(prev => ({
            ...prev,
            expanded: collapsing ? prev.expanded.filter(folder => folder !== path) : [...prev.expanded, path],
        }));
        if (!collapsing) load(path);
    }, [expanded, setNavTree, load]);

    return { rows, toggle, expandTo, settling: unread.length > 0, errors, retry: load };
}

/** The store browser supplies one folder's listing and tracks Git focus. */
export const useFileTree = (): FileTreeApi => {
    const client = useWorkerClient();
    const { currentPath } = useFileBrowsingPersistenceContext();
    const currentListing = useCurrentFolderListing();
    const revision = useStoreRevision();
    const expansion = useGlobalViewState('navTree', { expanded: [ROOT] as string[] });
    const cache = useNavTreeStore();
    const { setFocusedPath, setChildren } = cache;
    const tree = useDirectoryTree({ client, expansion, cache, revision, suppliedFolder: currentPath });
    const { expandTo } = tree;
    useEffect(() => { expandTo(currentPath); }, [currentPath, expandTo]);
    useEffect(() => { setFocusedPath(currentPath); }, [currentPath, setFocusedPath]);
    useEffect(() => {
        if (currentListing?.path !== currentPath) return;
        const { files } = currentListing;
        setChildren(prev => (sameListing(listingFor(prev, currentPath), files) ? prev : withListing(prev, currentPath, files)));
    }, [currentListing, currentPath, setChildren]);

    return { ...tree, toggle(path) { tree.toggle(path); setFocusedPath(path); } };
};
