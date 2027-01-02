import React, { memo } from 'react';
import { Tabs } from 'antd';
import { type ToolBarTab, useToolBarsOptional } from './ToolBars-ctx';
import { layoutGridMenuItem } from './LayoutGrid-cmp';
import { AreaOverlays } from './AreaOverlays';
import { BARS, BarSpec, CENTER_2_BAR_ID, CENTER_BAR_ID, MIN_BAR_WIDTH } from './barsModel';
import { SplitRow, type SplitPart } from '../../ui-foundation/layout';
import { SplitRow as PersistentSplitRow } from '../preferences/PersistentSplitRow';
import { DOCUMENT_TAB_ID, useDocumentContentOptional } from '../documents/DocumentContent-ctx';
import { Tooltip } from '../../ui-foundation/feedback/Tooltip';
import { ContextMenu } from '../../ui-foundation/interactions/ContextMenu';
import { CentralStackView, ToolBarHostContext, useCentralStackControls } from '../documents/CentralStack-ctx';
import { ManualTopicsMenu } from '../../user-manual/ManualTopicsMenu';
import type { ManualTopic } from '../../user-manual/manualNavigation';
import './ToolBars.css';

const ToolBarPane = memo(({ tab, spec }: { tab: ToolBarTab; spec: BarSpec }) =>
    <ToolBarHostContext.Provider value={tab.id}>{tab.render(spec)}</ToolBarHostContext.Provider>);

const withTabTooltip = (node: React.ReactElement, title: string) => {
    const { children } = node.props as React.PropsWithChildren;
    return React.cloneElement(node, undefined, React.Children.map(children, child => {
        // Ant Design provides an outer layout node and an inner, focusable tab button.
        if (!React.isValidElement<React.HTMLAttributes<HTMLElement>>(child) || child.props.role !== 'tab') return child;
        return (
            <Tooltip title={<strong>{title}</strong>} trigger={['hover', 'focus']}>
                {React.cloneElement(child, { 'aria-label': title })}
            </Tooltip>
        );
    }));
};

export const ToolBarControls: React.FC<{
    controls: React.ReactNode;
    documentation?: readonly ManualTopic[];
    centralControls?: React.ReactNode;
    trailingControls?: React.ReactNode;
}> = ({ controls, documentation, centralControls, trailingControls }) => {
    const help = !!documentation?.length && <ManualTopicsMenu topics={documentation} />;
    return (
        <div className="cms-tool-bar-controls" data-zoom-controls={centralControls ? '' : undefined}>
            {(controls || centralControls || (!trailingControls && help)) && (
                <div className="cms-tool-bar-actions">
                    {centralControls}
                    {controls}
                    {!trailingControls && help}
                </div>
            )}
            {trailingControls && <div className="cms-tool-bar-trailing">
                {trailingControls}
                {help}
            </div>}
        </div>
    );
};

interface ToolBarSlots {
    leadingControls?: React.ReactNode;
    centralControls?: React.ReactNode;
    trailingControls?: React.ReactNode;
}

const ToolBar: React.FC<ToolBarSlots & { spec: BarSpec; held: ToolBarTab[] }> = ({
    spec, held, leadingControls, centralControls, trailingControls,
}) => {
    const bars = useToolBarsOptional();
    const documentContent = useDocumentContentOptional();
    const active = bars?.activeIn(spec.id) ?? null;
    const activeTab = held.find(tab => tab.id === active);
    const tabContent = active === DOCUMENT_TAB_ID && documentContent ? documentContent : activeTab;
    const strip = useCentralStackControls(active, tabContent?.additionalPanels, tabContent?.documentation);
    if (!bars) return null;

    const hasControls = !!strip.controls || !!strip.documentation?.length || !!centralControls || !!trailingControls;
    const showStrip = held.length > 1 || !!leadingControls || hasControls;
    if (!held.length && !showStrip) {
        return <div className="cms-tool-bar-empty" data-testid={`tool-bar-${spec.id}`} />;
    }

    const focusBar = (event: React.SyntheticEvent<HTMLDivElement>) => {
        const target = event.target;
        if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
        if (!target.closest('[data-application-controls]')) bars.focusBar(spec.id);
    };

    const items = held.map(tab => ({
        key: tab.id,
        className: tab.flush ? 'cms-tool-bar-pane-flush' : undefined,
        forceRender: tab.forceRender,
        label: tab.icon == null ? <span aria-label={tab.title}>{tab.title}</span> : <>
            <span aria-hidden="true">{tab.icon}</span>
            <span className="cms-tool-bar-tab-title">{tab.title}</span>
        </>,
        children: <><ToolBarPane tab={tab} spec={spec} /><CentralStackView host={tab.id} /></>,
    }));

    return (
        <div
            className={`cms-tool-bar${showStrip ? '' : ' cms-tool-bar-single'}`}
            data-testid={`tool-bar-${spec.id}`}
            onPointerDownCapture={focusBar}
            onFocusCapture={focusBar}
        >
            <Tabs
                activeKey={active ?? undefined}
                onChange={tabId => bars.activate(spec.id, tabId)}
                items={items}
                size="small"
                renderTabBar={(props, DefaultTabBar) => (
                    <DefaultTabBar {...props}>
                        {node => {
                            const tab = held.find(tab => tab.id === node.key);
                            if (!tab) return node;
                            const trigger = tab.icon == null ? node : withTabTooltip(node, tab.title);
                            if (tab.pinned) return trigger;
                            return (
                                <ContextMenu key={tab.id} items={[layoutGridMenuItem(tab.id)]}>
                                    {trigger}
                                </ContextMenu>
                            );
                        }}
                    </DefaultTabBar>
                )}
                tabBarExtraContent={{
                    left: leadingControls && <div className="cms-tool-bar-leading" data-application-controls>
                        {leadingControls}
                    </div>,
                    right: hasControls && <ToolBarControls {...strip}
                        centralControls={centralControls} trailingControls={trailingControls} />,
                }}
            />
        </div>
    );
};

/** Side columns share the outer row with the central areas, which have their own split. */
export const ToolBarColumns: React.FC<ToolBarSlots> = ({ leadingControls, centralControls, trailingControls }) => {
    const bars = useToolBarsOptional();
    if (!bars) return null;

    const visible = BARS
        .filter(spec => bars.isSideOn(spec.side) && (spec.id !== CENTER_2_BAR_ID || bars.secondCentralArea))
        .map(spec => ({ spec, held: bars.tabsIn(spec.id) }))
        .filter(({ spec, held }) => spec.side === 'center' || held.length > 0);
    const first = visible[0]?.spec.id;
    const last = visible.at(-1)?.spec.id;
    const renderBar = ({ spec, held }: typeof visible[number]) => <ToolBar
        key={spec.id}
        spec={spec}
        held={held}
        leadingControls={spec.id === first ? leadingControls : undefined}
        centralControls={spec.id === CENTER_BAR_ID ? centralControls : undefined}
        trailingControls={spec.id === last ? trailingControls : undefined}
    />;

    const columns: SplitPart[] = [];
    for (const side of ['left', 'center', 'right'] as const) {
        const parts = visible.filter(({ spec }) => spec.side === side);
        if (!parts.length) continue;
        let content: React.ReactNode;
        if (side === 'center') {
            const areas = parts.map(part => ({
                name: part.spec.id,
                className: 'cms-tool-bar-center-area',
                children: <>
                    {renderBar(part)}
                    <AreaOverlays area={part.spec.id === CENTER_BAR_ID ? CENTER_BAR_ID : CENTER_2_BAR_ID} />
                </>,
            }));
            content = <PersistentSplitRow id="centralAreas" className="cms-tool-bar-centers" parts={areas} />;
        } else {
            content = <div className="cms-tool-bar-stack">{parts.map(renderBar)}</div>;
        }
        columns.push({
            name: side,
            className: `cms-tool-bar-side cms-tool-bar-side-${side}`,
            'data-testid': `tool-bar-side-${side}`,
            minDragWidth: side === 'center' ? undefined : MIN_BAR_WIDTH,
            children: content,
        });
    }

    return <>
        <SplitRow parts={columns} weights={bars.columnWeights} onWeightsChange={bars.setColumnWeights} />
        <AreaOverlays area="global" />
    </>;
};
