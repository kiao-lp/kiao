import React, { useState, useCallback, useRef } from 'react';
import { SearchResult } from 'src/core/files/service';
import { useWorkerClient } from 'kiao-worker';
import { WorkerClient } from 'kiao-worker';
import { useFileBrowsingPersistenceContext } from './FileBrowsingPersistence-ctx';

export type FileSearchValue = {
    searchResults: SearchResult[] | null;
    isSearching: boolean;
    /** What the server said about the last refused query, ready to show on the search box. */
    searchError: string | null;
    /** The server capped the result set; the query needs narrowing. */
    searchTruncated: boolean;
    search: (query: string) => Promise<boolean>;
    cancelSearch: () => void;
    clearSearch: () => void;
};

const defaultValue: FileSearchValue = {
    searchResults: null,
    isSearching: false,
    searchError: null,
    searchTruncated: false,
    search: async () => false,
    cancelSearch: () => { },
    clearSearch: () => { },
};

const Context = React.createContext<FileSearchValue>(defaultValue);

export const FileSearchProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null);
    const [isSearching, setIsSearching] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);
    const [searchTruncated, setSearchTruncated] = useState(false);
    const latestRequest = useRef(0);
    const workerClient = useWorkerClient();
    const { currentPath } = useFileBrowsingPersistenceContext();

    const search = useCallback(async (query: string) => {
        const request = ++latestRequest.current;
        setIsSearching(true);
        setSearchError(null);
        try {
            const fs = workerClient as WorkerClient;
            if (fs.search) {
                const { results, truncated } = await fs.search(currentPath || "", query);
                if (request !== latestRequest.current) return false;
                setSearchResults(results);
                setSearchTruncated(truncated);
                return true;
            } else {
                console.warn("Filesystem service does not support search");
            }
        } catch (e) {
            if (request !== latestRequest.current) return false;
            // The message is the server's plain-text complaint about the query. Leave the previous
            // results in place: a typo in the syntax should not wipe what the user was looking at.
            console.error(e);
            setSearchError(e instanceof Error ? e.message : String(e));
        } finally {
            if (request === latestRequest.current) setIsSearching(false);
        }
        return false;
    }, [workerClient, currentPath]);

    const cancelSearch = useCallback(() => {
        latestRequest.current += 1;
        setIsSearching(false);
    }, []);

    const clearSearch = useCallback(() => {
        cancelSearch();
        setSearchResults(null);
        setSearchError(null);
        setSearchTruncated(false);
    }, [cancelSearch]);

    return (
        <Context.Provider value={{ searchResults, isSearching, searchError, searchTruncated, search, cancelSearch, clearSearch }}>
            {children}
        </Context.Provider>
    );
};

export const useFileSearchContext = () => React.useContext(Context);
