import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useNavigationType } from 'react-router-dom';
import { BookOutlined, CloseOutlined } from '@ant-design/icons';
import { useAppRoute } from '../app-routes';
import { DOCUMENT_TAB_ID } from '../dashboard-ui/documents/DocumentContent-ctx';
import { ToolBarTabRegistration, useToolBars, type ToolBarTab } from '../dashboard-ui/toolbars/ToolBars-ctx';
import { barToShowIn, CENTER_BAR_ID, OFF } from '../dashboard-ui/toolbars/barsModel';
import { lazyComponent } from '../ui-foundation/react/lazyComponent';
import { IconButton } from '../ui-foundation/toolbar/IconButton';
import { useViewStateStore } from '../view-state';
import { MANUAL_TAB_ID, useManualNavigation } from './manualNavigation';

const ManualPanel = lazyComponent(() => import('./ManualPanel'));

const ManualCloseButton: React.FC = () => {
    const { place } = useToolBars();
    return <IconButton label="Close user manual" tooltip icon={<CloseOutlined aria-hidden />}
        onClick={() => place(MANUAL_TAB_ID, OFF)} />;
};

const manualTab: ToolBarTab = {
    id: MANUAL_TAB_ID,
    title: 'User manual',
    icon: <BookOutlined />,
    defaultBar: CENTER_BAR_ID,
    flush: true,
    render: bar => <ManualPanel bar={bar} close={<ManualCloseButton />} />,
    additionalPanels: <ManualCloseButton />,
};

export const ManualTabRegistration: React.FC = () => {
    const { page, visit, go } = useManualNavigation();
    const action = useNavigationType();
    const workTab = useAppRoute()?.route.panel ?? DOCUMENT_TAB_ID;
    const bars = useToolBars();
    const layout = useViewStateStore();
    const current = useRef(bars);
    current.current = bars;
    const shown = useRef<{
        page: string; visit: string; bar: string; previousTab: string | null; layout: typeof layout;
    }>(undefined);

    const close = useCallback(() => {
        const { bar, previousTab } = shown.current ?? {};
        const { activeIn, activate, tabsIn } = current.current;
        if (bar && previousTab && activeIn(bar) === MANUAL_TAB_ID && tabsIn(bar).some(tab => tab.id === previousTab)) {
            activate(bar, previousTab);
        }
        go(null);
    }, [go]);
    const tab = useMemo(() => ({ ...manualTab, onHide: close }), [close]);

    useEffect(() => {
        if (page === null) {
            shown.current = undefined;
            return;
        }
        if (!bars.tabs.some(item => item.id === MANUAL_TAB_ID)) return;

        const placement = bars.placementOf(MANUAL_TAB_ID);
        const bar = placement === OFF ? barToShowIn(manualTab, bars.secondCentralArea) : placement;
        if (!bar) return;
        const previous = shown.current;
        if (previous?.page === page && previous.visit === visit && previous.bar === bar && previous.layout === layout) return;

        const active = bars.activeIn(bar);
        let previousTab = active;
        if (active === MANUAL_TAB_ID) previousTab = previous?.previousTab ?? null;
        else if (!previous && action === 'POP' && bars.placementOf(workTab) === bar) previousTab = workTab;
        shown.current = { page, visit, bar, previousTab, layout };
        bars.showTab(MANUAL_TAB_ID);
    }, [page, visit, action, bars, workTab, layout]);

    return page === null ? null : <ToolBarTabRegistration tab={tab} />;
};
