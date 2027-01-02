import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAppRoute, usePageNavigationKey, useReplacePageSearch } from '../../app-routes';
import type { ToolsMenuItemDeclaration } from '../../extensibility/FileBasedPlugin';
import { useCentralStack } from '../documents/CentralStack-ctx';
import type { CentralPanel } from '../documents/CentralStack-ctx';
import { DOCUMENT_TAB_ID } from '../documents/DocumentContent-ctx';
import { useToolBars, type ToolBarsValue } from '../toolbars/ToolBars-ctx';
import { BARS, CENTER_2_BAR_ID, barToShowIn, isCenterBar } from '../toolbars/barsModel';

type OpenPanel = (panel: Omit<CentralPanel, 'host'>) => void;

interface ToolsMenuValue {
    items: ToolsMenuItemDeclaration[];
    itemsReady: boolean;
    openPanel: OpenPanel | null;
    registerTarget: (open: OpenPanel) => () => void;
}

const TOOL_QUERY_PARAM = 'tool';
const ToolsMenuContext = createContext<ToolsMenuValue | null>(null);

export const useToolsMenu = () => useContext(ToolsMenuContext);

export const ToolPanelLink: React.FC<{ id: string; children: React.ReactNode }> = ({ id, children }) => {
    const { pathname, search, hash } = useLocation();
    const tools = useToolsMenu();
    const item = tools?.items.find(item => item.id === id);
    const params = new URLSearchParams(search);
    params.set(TOOL_QUERY_PARAM, id);

    return <Link to={{ pathname, search: params.toString(), hash }} onClick={event => {
        if (!item || !tools?.openPanel || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        tools.openPanel({ ...item.panel, id });
    }}>{children}</Link>;
};

export const ToolsMenuProvider: React.FC<{
    items: ToolsMenuItemDeclaration[];
    itemsReady?: boolean;
    children: React.ReactNode;
}> = ({ items, itemsReady = true, children }) => {
    const [openPanel, setOpenPanel] = useState<OpenPanel | null>(null);
    const registerTarget = useCallback((open: OpenPanel) => {
        setOpenPanel(() => open);
        return () => setOpenPanel((current: OpenPanel | null) => current === open ? null : current);
    }, []);
    const value = useMemo(() => ({ items, itemsReady, openPanel, registerTarget }), [items, itemsReady, openPanel, registerTarget]);
    return <ToolsMenuContext.Provider value={value}>{children}</ToolsMenuContext.Provider>;
};

/** Connects the banner to the active central tab's panel stack. */
export const ToolsMenuStackTarget: React.FC = () => {
    const tools = useToolsMenu();
    return tools && <ToolsMenuStack items={tools.items} itemsReady={tools.itemsReady} registerTarget={tools.registerTarget} />;
};

const visibleToolPanelId = (panels: CentralPanel[], items: ToolsMenuItemDeclaration[], bars: ToolBarsValue) => {
    const hosts = new Set(BARS
        .filter(bar => bars.isSideOn(bar.side) && (bar.id !== CENTER_2_BAR_ID || bars.secondCentralArea))
        .map(bar => bars.activeIn(bar.id)));
    return panels.findLast(panel => {
        // Only the top of each visible host can contribute its address.
        return hosts.delete(panel.host ?? DOCUMENT_TAB_ID) && items.some(item => item.id === panel.id);
    })?.id ?? null;
};

const ToolsMenuStack: React.FC<Pick<ToolsMenuValue, 'items' | 'itemsReady' | 'registerTarget'>> = ({ items, itemsReady, registerTarget }) => {
    const { panels, push, close } = useCentralStack();
    const previousItems = useRef(items);
    const bars = useToolBars();
    const { search } = useLocation();
    const pageKey = usePageNavigationKey();
    const replaceSearch = useReplacePageSearch();
    const routeTabId = useAppRoute()?.route.panel ?? DOCUMENT_TAB_ID;
    const visibleTool = visibleToolPanelId(panels, items, bars);
    const restoredPage = useRef<string>(undefined);
    const current = useRef({ bars, pageKey });
    current.current = { bars, pageKey };

    const open = useCallback<OpenPanel>(panel => {
        const { bars, pageKey } = current.current;
        restoredPage.current = pageKey;
        push({ ...panel, host: bars.activeCentralTab() ?? DOCUMENT_TAB_ID });
    }, [push]);

    useEffect(() => registerTarget(open), [registerTarget, open]);
    useEffect(() => {
        const currentIds = new Set(items.map(item => item.id));
        for (const item of previousItems.current) {
            if (!currentIds.has(item.id)) close(item.id);
        }
        previousItems.current = items;
    }, [items, close]);

    useEffect(() => {
        const params = new URLSearchParams(search);
        const requested = params.get(TOOL_QUERY_PARAM);
        if (restoredPage.current !== pageKey && requested) {
            const item = items.find(item => item.id === requested);
            if (!item && !itemsReady) return;
            if (item) {
                const routeTab = bars.tabs.find(tab => tab.id === routeTabId);
                if (!routeTab) return;
                const placement = bars.placementOf(routeTabId);
                const routeBar = placement === 'off' ? barToShowIn(routeTab, bars.secondCentralArea) : placement;
                const host = routeBar && isCenterBar(routeBar) ? routeTabId : DOCUMENT_TAB_ID;
                const existing = panels.find(panel => panel.id === item.id);
                if (requested !== visibleTool || existing?.host !== host) {
                    if (!bars.tabs.some(tab => tab.id === host)) return;
                    if (bars.activeIn(bars.placementOf(host)) !== host) bars.showTab(host);
                    push({ ...(existing ?? item.panel), id: item.id, host });
                    return;
                }
            }
        }
        restoredPage.current = pageKey;

        if (visibleTool === requested) return;
        if (visibleTool) params.set(TOOL_QUERY_PARAM, visibleTool);
        else params.delete(TOOL_QUERY_PARAM);
        replaceSearch(params);
    }, [search, pageKey, visibleTool, items, itemsReady, bars, routeTabId, panels, push, replaceSearch]);
    return null;
};
