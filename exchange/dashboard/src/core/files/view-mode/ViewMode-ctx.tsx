import React, { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import { useGlobalViewState } from 'src/core/view-state/useViewState';
import { useViewportViewStateDoc, useViewStateStore } from 'src/core/view-state/ViewState-ctx';
import { readScope, SMALL_SCREEN_VIEW_STATE_DOC } from 'src/core/view-state/viewStateModel';

export type ViewMode = 'details' | 'grid';

const isViewMode = (v: unknown): v is ViewMode => v === 'details' || v === 'grid';

interface ViewModeContextValue {
    getViewMode: (currentPath: string) => ViewMode;
    /** The folder's own setting, or null when it has never been given one. */
    getOverride: (currentPath: string) => ViewMode | null;
    setViewMode: (currentPath: string, mode: ViewMode) => void;
    defaultMode: ViewMode;
    setDefaultMode: (mode: ViewMode) => void;
}

const ViewModeContext = createContext<ViewModeContextValue | null>(null);

export const ViewModeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const store = useViewStateStore();
    const [fileBrowser, setFileBrowser] = useGlobalViewState('fileBrowser', { viewMode: 'details' as ViewMode });
    const defaultMode = fileBrowser.viewMode;

    const folders = useSyncExternalStore(store.subscribe, () => store.getSnapshot().folders);

    const setDefaultMode = useCallback((mode: ViewMode) => {
        setFileBrowser({ viewMode: mode });
    }, [setFileBrowser]);

    const getOverride = useCallback((path: string): ViewMode | null => {
        const stored = readScope<{ viewMode?: ViewMode }>(folders[path], 'fileBrowser', {}).viewMode;
        return isViewMode(stored) ? stored : null;
    }, [folders]);

    const getViewMode = useCallback((currentPath: string): ViewMode => {
        return getOverride(currentPath) ?? defaultMode;
    }, [getOverride, defaultMode]);

    const setViewMode = useCallback((currentPath: string, mode: ViewMode) => {
        store.setFolderScope(currentPath, 'fileBrowser', { viewMode: mode });
    }, [store]);

    const value = useMemo(() => ({
        getViewMode,
        getOverride,
        setViewMode,
        defaultMode,
        setDefaultMode,
    }), [getViewMode, getOverride, setViewMode, defaultMode, setDefaultMode]);

    return <ViewModeContext.Provider value={value}>{children}</ViewModeContext.Provider>;
};

export const useViewMode = (currentPath: string): { mode: ViewMode; setMode: (m: ViewMode) => void } => {
    const ctx = useContext(ViewModeContext);
    const isSmall = useViewportViewStateDoc() === SMALL_SCREEN_VIEW_STATE_DOC;
    if (!ctx) throw new Error('useViewMode must be used within a ViewModeProvider');

    const resolved = ctx.getOverride(currentPath) ?? (isSmall ? 'grid' : ctx.defaultMode);

    return {
        mode: resolved,
        setMode: (m: ViewMode) => ctx.setViewMode(currentPath, m),
    };
};
