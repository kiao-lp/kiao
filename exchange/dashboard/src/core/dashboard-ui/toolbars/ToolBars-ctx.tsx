import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useGlobalViewState } from 'src/core/view-state';
import type { ManualTopic } from '../../user-manual/manualNavigation';
import { MIN_PART_SIZE, weightOf, weightsAfterDrag, type PartWeights } from '../../ui-foundation/layout/splitModel';
import {
    BarId,
    BarSide,
    BarSpec,
    CENTER_2_BAR_ID,
    CENTER_BAR_ID,
    DEFAULT_COLUMN_WEIGHTS,
    MIN_BAR_WIDTH,
    OFF,
    Placement,
    TabPlacements,
    acceptsPlacement,
    activeTabIn,
    barToShowIn,
    columnPixelWidth,
    columnWeightsFromPixels,
    isCenterBar,
    placementOf,
    placementsWithoutSecondCentralArea,
    tabsIn,
} from './barsModel';

/** A panel offered by the app or by a plugin, drawn in the bar chosen by the user. */
export interface ToolBarTab {
    id: string;
    title: string;
    icon?: React.ReactNode;
    /** Default placement; `OFF` lists the tab in the Show menu only. */
    defaultBar?: Placement;
    /** Handed the bar the tab is drawn in. */
    render: (bar: BarSpec) => React.ReactNode;
    /** Controls drawn on the right of the tab strip while this tab is active. */
    additionalPanels?: React.ReactNode;
    documentation?: readonly ManualTopic[];
    /** Lets a URL-owned panel close through the layout grid. */
    onHide?: () => void;
    /** Opts out of the bar inset for edge-to-edge rows. */
    flush?: boolean;
    /** Mounts before first view; set on the document tab. */
    forceRender?: boolean;
    /** Document tab only: fixed to its bar, leads it, hidden from the Show menu. */
    pinned?: boolean;
}

export interface ToolBarsValue {
    /** Every registered tab, in registration order. */
    tabs: ToolBarTab[];
    /** The tab's placement for this screen size. */
    placementOf: (tabId: string) => Placement;
    /** Moves a tab; moving to a hidden bar reveals it. */
    place: (tabId: string, placement: Placement) => void;
    /** Restores and selects the tab, optionally moving it to the requested bar. */
    showTab: (tabId: string, target?: BarId) => void;
    tabsIn: (bar: BarId) => ToolBarTab[];
    /** The tab a bar is showing, or null when it holds none. */
    activeIn: (bar: BarId) => string | null;
    /** Active tab in the last central area used, falling back to the first area. */
    activeCentralTab: () => string | null;
    focusBar: (bar: BarId) => void;
    activate: (bar: BarId, tabId: string) => void;
    isSideOn: (side: BarSide) => boolean;
    toggleSide: (side: BarSide) => void;
    /** The second central area exists, and is therefore visible. */
    secondCentralArea: boolean;
    /** Switching the second area off moves its panels to the first area. */
    setSecondCentralArea: (second: boolean) => void;
    columnWeights: PartWeights;
    setColumnWeights: React.Dispatch<React.SetStateAction<PartWeights>>;
    /** Pixel access to the configured three-column layout for plugin callers. */
    widthOf: (side: BarSide) => number;
    setWidth: (side: BarSide, width: number) => void;
    registerTab: (tab: ToolBarTab) => void;
    unregisterTab: (id: string) => void;
}

const ToolBarsContext = createContext<ToolBarsValue | null>(null);

export const useToolBars = (): ToolBarsValue => {
    const context = useContext(ToolBarsContext);
    if (!context) throw new Error('useToolBars must be used within a ToolBarsProvider');
    return context;
};

/** For controls that can also render outside the layout. */
export const useToolBarsOptional = (): ToolBarsValue | null => useContext(ToolBarsContext);

/** Registers a tab and keeps its definition current for as long as it is mounted. */
export const ToolBarTabRegistration: React.FC<{ tab: ToolBarTab }> = ({ tab }) => {
    const { registerTab, unregisterTab } = useToolBars();

    useEffect(() => {
        registerTab(tab);
    }, [registerTab, tab]);

    useEffect(() => () => unregisterTab(tab.id), [unregisterTab, tab.id]);

    return null;
};

interface ToolBarLayout {
    off?: BarId[];
    weights?: PartWeights;
    /** Pixel widths saved by earlier Dashboard versions. */
    width?: Partial<Record<BarSide, number>>;
    secondCentralArea?: boolean;
    placement?: TabPlacements;
    selected?: Record<string, string | undefined>;
}

const defaultOff: BarId[] = [];

/** Toolbar layout and selection persist globally for each screen size. */
export const ToolBarsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [tabs, setTabs] = useState<ToolBarTab[]>([]);
    const focusedCentralBar = useRef(CENTER_BAR_ID);
    const focusBar = useCallback((bar: BarId) => {
        if (isCenterBar(bar)) focusedCentralBar.current = bar;
    }, []);

    const [layout, setLayout] = useGlobalViewState<ToolBarLayout>('toolBars', { off: defaultOff });

    const secondCentralArea = layout.secondCentralArea === true;
    const { placement: placements = {}, selected = {}, off = defaultOff } = layout;

    const registerTab = useCallback((tab: ToolBarTab) => {
        setTabs(prev => {
            const known = prev.some(t => t.id === tab.id);
            return known ? prev.map(t => (t.id === tab.id ? tab : t)) : [...prev, tab];
        });
    }, []);

    const unregisterTab = useCallback((id: string) => {
        setTabs(prev => prev.filter(t => t.id !== id));
    }, []);

    // Unregistered tabs use the layout's default placement.
    const placementFor = useCallback(
        (tabId: string) => placementOf(placements, tabs.find(t => t.id === tabId) ?? { id: tabId }, secondCentralArea),
        [placements, tabs, secondCentralArea],
    );

    const place = useCallback((tabId: string, placement: Placement) => {
        // Pinned tabs refuse moves.
        const tab = tabs.find(t => t.id === tabId);
        if (tab?.pinned) return;
        if (placement === OFF && tab?.onHide) {
            tab.onHide();
            return;
        }
        if (placement !== OFF && tab && !acceptsPlacement(tab, placement, secondCentralArea)) return;
        // Placing reveals the bar; removing reveals nothing.
        setLayout(prev => ({
            ...prev,
            off: placement === OFF ? prev.off : (prev.off ?? defaultOff).filter(bar => bar !== placement),
            placement: { ...prev.placement, [tabId]: placement },
        }));
    }, [setLayout, tabs, secondCentralArea]);

    const setSecondCentralArea = useCallback((second: boolean) => {
        if (second) {
            setLayout(prev => ({ ...prev, secondCentralArea: true }));
            return;
        }
        setLayout(prev => ({
            ...prev,
            secondCentralArea: false,
            placement: placementsWithoutSecondCentralArea(prev.placement ?? {}),
        }));
    }, [setLayout]);

    const activate = useCallback((bar: BarId, tabId: string) => {
        focusBar(bar);
        setLayout(prev => ({ ...prev, selected: { ...prev.selected, [bar]: tabId } }));
    }, [setLayout, focusBar]);

    const toggleSide = useCallback((side: BarSide) => {
        if (side === 'center') return;
        setLayout(prev => {
            const hidden = prev.off ?? defaultOff;
            return { ...prev, off: hidden.includes(side) ? hidden.filter(id => id !== side) : [...hidden, side] };
        });
    }, [setLayout]);

    const showTab = useCallback((tabId: string, target?: BarId) => {
        const knownTab = tabs.find(t => t.id === tabId);
        const tab = knownTab ?? { id: tabId };
        const revealSecond = target === CENTER_2_BAR_ID;
        const withSecond = secondCentralArea || revealSecond;
        if (target !== undefined && (target === OFF || !acceptsPlacement(tab, target, withSecond))) return;
        const current = placementOf(placements, tab, withSecond);
        const bar = target ?? (current === OFF ? barToShowIn(tab, withSecond) : current);
        if (!bar) return;
        const rememberPlacement = current !== bar || (target !== undefined && !knownTab?.pinned);
        focusBar(bar);
        setLayout(prev => ({
            ...prev,
            ...(revealSecond && { secondCentralArea: true }),
            off: (prev.off ?? defaultOff).filter(id => id !== bar),
            placement: rememberPlacement ? { ...prev.placement, [tabId]: bar } : prev.placement,
            selected: { ...prev.selected, [bar]: tabId },
        }));
    }, [tabs, placements, setLayout, secondCentralArea, focusBar]);

    const columnWeights = useMemo(() => layout.weights ?? (layout.width
        ? columnWeightsFromPixels(layout.width, window.innerWidth)
        : DEFAULT_COLUMN_WEIGHTS), [layout.weights, layout.width]);

    const setColumnWeights = useCallback<React.Dispatch<React.SetStateAction<PartWeights>>>(update => {
        setLayout(({ width, ...prev }) => ({
            ...prev, weights: typeof update === 'function' ? update(prev.weights ?? columnWeights) : update,
        }));
    }, [setLayout, columnWeights]);

    useEffect(() => {
        if (layout.width && !layout.weights) setColumnWeights(columnWeights);
    }, [layout.width, layout.weights, setColumnWeights, columnWeights]);

    const widthOf = useCallback((side: BarSide) => columnPixelWidth(columnWeights, side, window.innerWidth), [columnWeights]);
    const setWidth = useCallback((side: BarSide, width: number) => {
        setColumnWeights(weights => {
            const neighbor = side === 'center' ? 'right' : 'center';
            const beforeSize = columnPixelWidth(weights, side, window.innerWidth);
            const pair = weightsAfterDrag({
                beforeSize, afterSize: columnPixelWidth(weights, neighbor, window.innerWidth),
                beforeWeight: weightOf(weights, side), afterWeight: weightOf(weights, neighbor),
                beforeExtra: 0, afterExtra: 0,
                beforeMin: side === 'center' ? MIN_PART_SIZE : MIN_BAR_WIDTH,
                afterMin: neighbor === 'center' ? MIN_PART_SIZE : MIN_BAR_WIDTH,
            }, width - beforeSize);
            return { ...weights, [side]: pair.before, [neighbor]: pair.after };
        });
    }, [setColumnWeights]);

    const activeIn = useCallback(
        (bar: BarId) => activeTabIn(tabs, placements, selected, bar, secondCentralArea),
        [tabs, placements, selected, secondCentralArea],
    );

    const activeCentralTab = useCallback(() => {
        const bar = secondCentralArea ? focusedCentralBar.current : CENTER_BAR_ID;
        return activeIn(bar) ?? activeIn(CENTER_BAR_ID);
    }, [activeIn, secondCentralArea]);

    const value = useMemo<ToolBarsValue>(() => ({
        tabs,
        placementOf: placementFor,
        place,
        showTab,
        tabsIn: (bar: BarId) => tabsIn(tabs, placements, bar, secondCentralArea),
        activeIn,
        activeCentralTab,
        focusBar,
        activate,
        isSideOn: (side: BarSide) => side === 'center' || !off.includes(side),
        toggleSide,
        secondCentralArea,
        setSecondCentralArea,
        columnWeights,
        setColumnWeights,
        widthOf,
        setWidth,
        registerTab,
        unregisterTab,
    }), [
        tabs, placements, placementFor, place, showTab, activeIn, activeCentralTab, focusBar, activate,
        off, toggleSide, secondCentralArea, setSecondCentralArea, columnWeights, setColumnWeights, widthOf, setWidth,
        registerTab, unregisterTab,
    ]);

    return <ToolBarsContext.Provider value={value}>{children}</ToolBarsContext.Provider>;
};
