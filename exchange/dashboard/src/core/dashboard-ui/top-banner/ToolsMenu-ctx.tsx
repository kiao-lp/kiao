import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ToolsMenuItemDeclaration } from '../../extensibility/FileBasedPlugin';
import { useCentralStack } from '../documents/CentralStack-ctx';
import type { CentralPanel } from '../documents/CentralStack-ctx';
import { DOCUMENT_TAB_ID } from '../documents/DocumentContent-ctx';
import { useToolBarsOptional } from '../toolbars/ToolBars-ctx';

type OpenPanel = (panel: Omit<CentralPanel, 'host'>) => void;

interface ToolsMenuValue {
    items: ToolsMenuItemDeclaration[];
    openPanel: OpenPanel | null;
    registerTarget: (open: OpenPanel) => () => void;
}

const ToolsMenuContext = createContext<ToolsMenuValue | null>(null);

export const useToolsMenu = () => useContext(ToolsMenuContext);

export const ToolsMenuProvider: React.FC<{
    items: ToolsMenuItemDeclaration[];
    children: React.ReactNode;
}> = ({ items, children }) => {
    const [openPanel, setOpenPanel] = useState<OpenPanel | null>(null);
    const registerTarget = useCallback((open: OpenPanel) => {
        setOpenPanel(() => open);
        return () => setOpenPanel((current: OpenPanel | null) => current === open ? null : current);
    }, []);
    const value = useMemo(() => ({ items, openPanel, registerTarget }), [items, openPanel, registerTarget]);
    return <ToolsMenuContext.Provider value={value}>{children}</ToolsMenuContext.Provider>;
};

/** Connects the banner to the active central tab's panel stack. */
export const ToolsMenuStackTarget: React.FC = () => {
    const tools = useToolsMenu();
    const registerTarget = tools?.registerTarget;
    const items = tools?.items;
    const { push, close } = useCentralStack();
    const previousItems = useRef(items);
    const bars = useToolBarsOptional();
    const barsRef = useRef(bars);
    barsRef.current = bars;
    const open = useCallback<OpenPanel>(panel => {
        push({ ...panel, host: barsRef.current?.activeCentralTab() ?? DOCUMENT_TAB_ID });
    }, [push]);

    useEffect(() => registerTarget?.(open), [registerTarget, open]);
    useEffect(() => {
        const currentIds = new Set(items?.map(item => item.id));
        for (const item of previousItems.current ?? []) {
            if (!currentIds.has(item.id)) close(item.id);
        }
        previousItems.current = items;
    }, [items, close]);
    return null;
};
