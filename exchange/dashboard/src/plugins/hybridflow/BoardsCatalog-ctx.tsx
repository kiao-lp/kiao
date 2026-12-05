import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useState } from 'react';
import { useGlobalViewState } from '@kiao-dashboard-core';
import { useHybridflowClient } from './service/HybridflowClient-ctx';
import type { HybridflowClient } from './service/HybridflowClient';
import type { BoardSummary, FolderDto } from './service/types';

interface BoardsCatalog {
    boards: BoardSummary[];
    folders: FolderDto[];
}

interface BoardsCatalogValue {
    client: HybridflowClient | null;
    catalog: BoardsCatalog | null;
    error: string | null;
    loading: boolean;
    reload: () => void;
    subscribe: () => () => void;
    showArchived: boolean;
    setShowArchived: (show: boolean) => void;
    expandedFolders: ReadonlySet<string>;
    toggleFolder: (id: string) => void;
    expandFolder: (id: string) => void;
    forgetFolder: (id: string) => void;
}

const BoardsCatalogContext = createContext<BoardsCatalogValue | null>(null);

export const useBoardsCatalog = (): BoardsCatalogValue => {
    const catalog = useContext(BoardsCatalogContext);
    if (!catalog) throw new Error('useBoardsCatalog must be used within a BoardsCatalogProvider');
    return catalog;
};

/** The boards lists and node move menu share the catalogue while one is in use. */
export const BoardsCatalogProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const client = useHybridflowClient();
    const [catalog, setCatalog] = useState<BoardsCatalog | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [showArchived, setShowArchived] = useState(false);
    const [loadVersion, reload] = useReducer((version: number) => version + 1, 0);
    const [consumers, setConsumers] = useState(0);
    const inUse = consumers > 0;

    const subscribe = useCallback(() => {
        setConsumers(count => count + 1);
        return () => setConsumers(count => count - 1);
    }, []);

    useEffect(() => {
        if (!client || !inUse) return;
        let active = true;
        setLoading(true);
        void Promise.all([client.boards(showArchived), client.boardFolders()]).then(([boards, folders]) => {
            if (!active) return;
            setCatalog({
                boards: [...boards].sort((a, b) => a.name.localeCompare(b.name)),
                folders: [...folders].sort((a, b) => a.name.localeCompare(b.name)),
            });
            setError(null);
        }).catch(cause => {
            if (active) setError(cause instanceof Error ? cause.message : String(cause));
        }).finally(() => {
            if (active) setLoading(false);
        });
        return () => { active = false; };
    }, [client, inUse, loadVersion, showArchived]);

    const [expandedIds, setExpandedIds] = useGlobalViewState<string[]>('hybridflowBoardFolders', []);
    const expandedFolders = useMemo(() => new Set(expandedIds), [expandedIds]);
    const toggleFolder = useCallback((id: string) => {
        setExpandedIds(held => held.includes(id) ? held.filter(folder => folder !== id) : [...held, id]);
    }, [setExpandedIds]);
    const expandFolder = useCallback((id: string) => {
        setExpandedIds(held => held.includes(id) ? held : [...held, id]);
    }, [setExpandedIds]);
    const forgetFolder = useCallback((id: string) => {
        setExpandedIds(held => held.filter(folder => folder !== id));
    }, [setExpandedIds]);

    const value = useMemo(() => ({
        client, catalog, error, loading, reload, subscribe,
        showArchived, setShowArchived, expandedFolders, toggleFolder, expandFolder, forgetFolder,
    }), [client, catalog, error, loading, reload, subscribe, showArchived, expandedFolders, toggleFolder, expandFolder, forgetFolder]);

    return <BoardsCatalogContext.Provider value={value}>{children}</BoardsCatalogContext.Provider>;
};
