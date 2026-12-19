import React, { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { useToolBars } from '../toolbars/ToolBars-ctx';
import { useAppRoute, usePageNavigationKey } from '../../app-routes';
import { DOCUMENT_TAB_ID } from '../documents/DocumentContent-ctx';

/** A URL reveals its target tab once; panel routes keep the document mounted. */
export const AppRouteView: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const page = useAppRoute();
    const { pathname, search, hash } = useLocation();
    const key = usePageNavigationKey();
    const action = useNavigationType();
    const { tabs, showTab } = useToolBars();
    const panel = page?.route.panel;
    const prefix = page?.route.prefix;
    const address = pathname + search + hash;
    const targetTab = page ? panel : DOCUMENT_TAB_ID;
    const shown = useRef<{ key: string; address?: string; prefix?: string; tabId?: string }>({ key: '' });

    useEffect(() => {
        if (shown.current.key !== key) {
            const keepTab = action === 'REPLACE' && shown.current.address !== address
                && shown.current.prefix === prefix && shown.current.tabId === panel;
            shown.current = { key, address, prefix, tabId: keepTab ? panel : undefined };
        }
        if (!targetTab || shown.current.tabId === targetTab) return;
        if (!tabs.some(tab => tab.id === targetTab)) return;
        shown.current.tabId = targetTab;
        showTab(targetTab);
    }, [key, action, address, prefix, panel, targetTab, tabs, showTab]);

    return <>
        {page && !panel ? page.route.render() : children}
        {panel && page?.route.render()}
    </>;
};
