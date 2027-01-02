import React, { useState, useCallback, useRef } from "react";
import { FileDto } from "src/core/files/service";
import { useWorkerClient } from "kiao-worker";
import { useFileBrowsingPersistenceContext } from "./FileBrowsingPersistence-ctx";

interface FolderListing {
    path: string;
    files: FileDto[];
}

const EMPTY_FILES: FileDto[] = [];
const Context = React.createContext<FolderListing | null>(null);
const RefreshContext = React.createContext<() => void>(() => { });
const RevisionContext = React.createContext<number>(0);

const Provider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [listing, setListing] = useState<FolderListing | null>(null);
    const [revision, setRevision] = useState(0);
    const latestRequest = useRef(0);
    const { currentPath } = useFileBrowsingPersistenceContext();
    const client = useWorkerClient();

    const fetchFiles = useCallback(async () => {
        const request = ++latestRequest.current;
        try {
            const files = await client.listFiles(currentPath);
            if (request !== latestRequest.current) return;
            setListing(prev => prev?.path === currentPath && JSON.stringify(prev.files) === JSON.stringify(files)
                ? prev : { path: currentPath, files });
        } catch (error) {
            console.error("Failed to list files", error);
        }
    }, [currentPath, client]);

    // A long-running command can finish after the user has opened another folder.
    const fetchCurrent = useRef(fetchFiles);
    React.useEffect(() => {
        fetchCurrent.current = fetchFiles;
        fetchFiles();
    }, [fetchFiles]);

    // Re-reads the browsed folder and bumps revision so other listings re-read.
    // Needed when a non-browsed folder changes via its own context menu.
    const refresh = useCallback(() => {
        setRevision(previous => previous + 1);
        return fetchCurrent.current();
    }, []);

    return (
        <Context.Provider value={listing}>
            <RevisionContext.Provider value={revision}>
                <RefreshContext.Provider value={refresh}>
                    {children}
                </RefreshContext.Provider>
            </RevisionContext.Provider>
        </Context.Provider>
    );
};

export const CurrentFileListProvider = Provider;
export const useCurrentFolderListing = () => React.useContext(Context);
export const useCurrentFileListContext = () => useCurrentFolderListing()?.files ?? EMPTY_FILES;
export const useRefreshFileList = () => React.useContext(RefreshContext);

/** Store change counter from load. A new value signals re-reading listings. */
export const useStoreRevision = () => React.useContext(RevisionContext);
