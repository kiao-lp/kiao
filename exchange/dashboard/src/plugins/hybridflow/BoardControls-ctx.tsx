import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { lazyComponent } from '@kiao-dashboard-core';
import { useHybridflow } from './Hybridflow-ctx';
import { boardTags, filterFlowNodes, keptTags, toggleTag } from './boardFilter';

const InteractiveBoardDialog = lazyComponent(() => import('./components/InteractiveBoardDialog'));

export const BOARD_ZOOM_LEVELS = [0.25, 0.5, 0.7, 0.8, 0.9, 1, 1.25];

interface BoardControlsValue {
    openInteractiveDialog: () => void;
    zoom: number;
    setZoom: (zoom: number) => void;
    tags: string[];
    filter: string[];
    toggle: (label: string) => void;
    clear: () => void;
    shown: number;
    total: number;
}

const BoardControlsContext = createContext<BoardControlsValue | null>(null);

export const useBoardControls = (): BoardControlsValue => {
    const context = useContext(BoardControlsContext);
    if (!context) throw new Error('useBoardControls must be used within a BoardControlsProvider');
    return context;
};

/** The board's view state: read size and tag filter. */
export const BoardControlsProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const { content, board } = useHybridflow();
    const [dialogBoard, setDialogBoard] = useState<string>();
    const openInteractiveDialog = useCallback(() => setDialogBoard(board?.id), [board?.id]);
    useEffect(() => { setDialogBoard(undefined); }, [board?.id]);
    const [zoom, setZoom] = useState(1);
    const [filter, setFilter] = useState<string[]>([]);

    const nodes = useMemo(
        () => (content?.flowNodes ?? []).filter(flowNode => !flowNode.archived),
        [content]);
    const tags = useMemo(() => boardTags(nodes), [nodes]);
    useEffect(() => setFilter(held => (held.length ? keptTags(held, tags) : held)), [tags]);

    const toggle = useCallback((label: string) => setFilter(held => toggleTag(held, label)), []);
    const clear = useCallback(() => setFilter([]), []);

    const value = useMemo(() => ({
        openInteractiveDialog, zoom, setZoom, tags, filter, toggle, clear,
        shown: filterFlowNodes(nodes, filter).length,
        total: nodes.length,
    }), [openInteractiveDialog, zoom, tags, filter, toggle, clear, nodes]);

    // Resizing the window can remount the toolbar in another layout. Keep the draft with the board.
    return <BoardControlsContext.Provider value={value}>
        {children}
        {board && dialogBoard === board.id && <InteractiveBoardDialog board={board} close={() => setDialogBoard(undefined)} />}
    </BoardControlsContext.Provider>;
};
