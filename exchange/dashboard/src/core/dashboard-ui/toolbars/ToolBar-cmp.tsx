import React, { memo } from 'react';
import { Tabs } from 'antd';
import { type ToolBarTab, useToolBarsOptional } from './ToolBars-ctx';
import { layoutGridMenuItem } from './LayoutGrid-cmp';
import { BarSpec, MIN_BAR_WIDTH, barsOfSide } from './barsModel';
import { SplitRow, type SplitPart } from '../../ui-foundation/layout';
import { SplitRow as PersistentSplitRow } from '../preferences/PersistentSplitRow';
import { DOCUMENT_TAB_ID, useDocumentContentOptional } from '../documents/DocumentContent-ctx';
import { ContextMenu } from '../../ui-foundation/interactions/ContextMenu';
import { CentralStackView, useCentralStackControls } from '../documents/CentralStack-ctx';
import './ToolBars.css';

const ToolBarPane = memo(({ tab, spec }: { tab: ToolBarTab; spec: BarSpec }) => <>{tab.render(spec)}</>);

/** One bar; the strip shows for multiple tabs or active-tab controls. */
const ToolBar: React.FC<{ spec: BarSpec }> = ({ spec }) => {
    const bars = useToolBarsOptional();
    const documentContent = useDocumentContentOptional();
    const held = bars?.tabsIn(spec.id) ?? [];
    const active = bars?.activeIn(spec.id) ?? null;
    const tabControls = active === DOCUMENT_TAB_ID && documentContent
        ? documentContent.additionalPanels
        : held.find(tab => tab.id === active)?.additionalPanels;
    const additionalPanels = useCentralStackControls(active, tabControls);
    if (!bars || held.length === 0) return null;

    const showStrip = held.length > 1 || !!additionalPanels;

    const items = held.map(tab => ({
        key: tab.id,
        className: tab.flush ? 'cms-tool-bar-pane-flush' : undefined,
        forceRender: tab.forceRender,
        label: (
            <span aria-label={tab.title}>{tab.icon ?? tab.title}</span>
        ),
        children: <><ToolBarPane tab={tab} spec={spec} /><CentralStackView host={tab.id} /></>,
    }));

    return (
        <div
            className={`cms-tool-bar${showStrip ? '' : ' cms-tool-bar-single'}`}
            data-testid={`tool-bar-${spec.id}`}
            onPointerDownCapture={() => bars.focusBar(spec.id)}
            onFocusCapture={() => bars.focusBar(spec.id)}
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
                            if (!tab || tab.pinned) return node;
                            return (
                                <ContextMenu key={tab.id} items={[layoutGridMenuItem(tab.id)]}>
                                    {node}
                                </ContextMenu>
                            );
                        }}
                    </DefaultTabBar>
                )}
                tabBarExtraContent={additionalPanels && (
                    <div className="cms-tool-bar-controls">{additionalPanels}</div>
                )}
            />
        </div>
    );
};

/** Side columns share the outer row with the central areas, which have their own split. */
export const ToolBarColumns: React.FC = () => {
    const bars = useToolBarsOptional();
    if (!bars) return null;

    const columns: SplitPart[] = [];
    for (const side of ['left', 'center', 'right'] as const) {
        if (!bars.isSideOn(side)) continue;
        const specs = barsOfSide(side, bars.secondCentralArea);
        let content: React.ReactNode;
        if (side === 'center') {
            const areas = specs.map(spec => ({
                name: spec.id,
                className: 'cms-tool-bar-center-area',
                children: bars.tabsIn(spec.id).length
                    ? <ToolBar spec={spec} />
                    : <div className="cms-tool-bar-empty" data-testid={`tool-bar-${spec.id}`} />,
            }));
            content = <PersistentSplitRow id="centralAreas" className="cms-tool-bar-centers" parts={areas} />;
        } else {
            const occupied = specs.filter(spec => bars.tabsIn(spec.id).length);
            if (!occupied.length) continue;
            content = <div className="cms-tool-bar-stack">
                {occupied.map(spec => <ToolBar key={spec.id} spec={spec} />)}
            </div>;
        }
        columns.push({
            name: side,
            className: `cms-tool-bar-side cms-tool-bar-side-${side}`,
            'data-testid': `tool-bar-side-${side}`,
            minDragWidth: side === 'center' ? undefined : MIN_BAR_WIDTH,
            children: content,
        });
    }

    return <SplitRow parts={columns} weights={bars.columnWeights} onWeightsChange={bars.setColumnWeights} />;
};
