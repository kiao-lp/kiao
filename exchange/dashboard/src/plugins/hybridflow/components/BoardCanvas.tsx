import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, type MenuProps } from 'antd';
import {
    CaretRightOutlined, CodeOutlined, CopyOutlined, DeleteOutlined, DashboardOutlined, FieldTimeOutlined, GroupOutlined,
    ExportOutlined, FormOutlined, PlayCircleOutlined, PoweroffOutlined, SnippetsOutlined, UserOutlined,
} from '@ant-design/icons';
import { Clipboard, ContextMenu, message, Tooltip, ZoomSurface } from '@kiao-dashboard-core';
import { useBoardHighlights } from '@kiao-dashboard-kit/capabilities';
import { BOARD_ZOOM_LEVELS } from '../BoardControls-ctx';
import { FlowNode, flowNodeInput, Workflow } from '../boardContent';
import {
    KiaoReadyGlyph, BoardArrows, boardArrows, boardMarkdown, boardScene, cardBox, CANVAS_MARGIN, CardBox, cardSizeOf,
    minSizeOf, nominalHeightOf, spotsToPlace, symbolKindOf, DEFAULT_LINK_STYLE, spotAt,
    useLabelSizes, useSymbolDetails, type BoardArrow, type BoardScene, type FlowNodeSpot, type FlowNodeSize,
} from '@kiao-dashboard-kit/board-drawing';
import { ARRANGE_SERPENTINE_LABEL } from '../constants';
import { BOARD_ATTRIBUTE, FLOW_NODE_AGENT_LABEL_ATTRIBUTE } from '../boardDom';
import { LIMITER_BRANCHES } from '../flowNodeLimiter';
import { hasCompleted } from '../flowNodeStatus';
import { FLOW_NODE_TYPE_ORDER, FlowNodeType, PARALLEL_GATEWAY } from '../flowNodeType';
import type { BoardGroup, LayoutMove, LayoutSelection } from '../service/types';
import { renderNodeContext, roleValues } from '../nodeContext';
import { successorIds } from '../flowConnections';
import { selectionBounds, stretchHandles } from '../selectionStretch';
import { useSelectionStretch } from '../useSelectionStretch';
import { useStretchOverlaps } from '../useStretchOverlaps';
import { useCardHeights } from '../useCardHeights';
import { SpotDrag } from '../useSpotDrag';
import { useBoxSelect } from '../useBoxSelect';
import { CardResize, ResizeEdge, ResizeTarget, useCardResize } from '../useCardResize';
import {
    FlowNodeCard, BranchGlyph, HybridTaskGlyph, RoleGlyph,
    type FlowNodeChainProps, type FlowNodeMenuProps, type FlowNodeNextProps, type FlowNodePlayProps,
    type FlowNodeSessionLink, type FlowNodeWorkProps,
} from './FlowNodeCard';
import { useSchemaValues } from './SchemaValueSelect';
import styles from '../Hybridflow.module.css';

/** The id the arrowhead is defined under. */
const ARROW_HEAD = 'board-arrow-head';

/** Creation labels for the canvas menu. */
const NEW_LABEL: Record<FlowNodeType, string> = {
    ai: 'New AI node',
    human: 'New Human node',
    hybrid: 'New Hybrid task',
    call: 'New Call task',
    'system-script': 'New Script',
    start: 'New Start',
    'kiao-ready': 'New Kiao Ready',
    end: 'New End',
    shutdown: 'New Shutdown',
    scheduler: 'New Scheduler',
    'harness-usage': 'New Harness usage',
    [PARALLEL_GATEWAY]: 'New Parallel gateway',
    'exclusive-gateway': 'New Exclusive gateway',
    limiter: 'New Limiter',
    note: 'New Note',
    value: 'New Value',
    role: 'New Role',
};

const NEW_GLYPH: Record<FlowNodeType, React.ReactNode> = {
    ai: <PlayCircleOutlined />,
    human: <UserOutlined />,
    hybrid: <HybridTaskGlyph />,
    call: <ExportOutlined />,
    'system-script': <CodeOutlined />,
    start: <CaretRightOutlined />,
    'kiao-ready': <KiaoReadyGlyph enabled size={14} />,
    end: <span className={styles.menuEndEvent} />,
    shutdown: <PoweroffOutlined />,
    scheduler: <FieldTimeOutlined />,
    'harness-usage': <DashboardOutlined />,
    [PARALLEL_GATEWAY]: <BranchGlyph />,
    'exclusive-gateway': <BranchGlyph cross />,
    limiter: <BranchGlyph cross />,
    note: <SnippetsOutlined />,
    value: <SnippetsOutlined />,
    role: <RoleGlyph size={14} />,
};

const newFlowNodeItems = (testId: string, add: (type: FlowNodeType) => void) =>
    FLOW_NODE_TYPE_ORDER.map(type => ({
        key: `new-${type}`,
        // Ant Design applies the spacing class to the icon element.
        icon: <span className={styles.menuIcon} aria-hidden="true">{NEW_GLYPH[type]}</span>,
        label: <span data-testid={testId} data-type={type}>{NEW_LABEL[type]}</span>,
        onClick: () => add(type),
    }));

/** Match the layout planner's path check on links between selected cards. */
function isDirectedPath(cardIds: readonly string[], links: readonly BoardArrow[]): boolean {
    if (cardIds.length < 2) return false;
    const selected = new Set(cardIds);
    const successors = new Map<string, string>();
    const hasPredecessor = new Set<string>();
    for (const { from, to } of links) {
        if (!selected.has(from) || !selected.has(to) || successors.get(from) === to) continue;
        if (successors.has(from) || hasPredecessor.has(to)) return false;
        successors.set(from, to);
        hasPredecessor.add(to);
    }

    // With unique predecessors, a walk from a root cannot enter a cycle.
    let length = 0;
    for (let id = cardIds.find(id => !hasPredecessor.has(id)); id !== undefined; id = successors.get(id)) {
        length++;
    }
    return length === cardIds.length;
}

type ShownWorkflow = BoardScene['groups'][number];

interface BoardCanvasProps {
    handle: string;
    applyLayout: (request: LayoutSelection | { moves: LayoutMove[] }, onError: (message: string) => void) => void;
    boardGroup?: BoardGroup | null;

    shown: FlowNode[];

    flowNodes: FlowNode[];

    workflows: Workflow[];

    selectedWorkflowId: string | null;

    zoom: number;
    onZoomChange: (zoom: number) => void;

    onPlace: (spots: Map<string, FlowNodeSpot>) => void;

    onAdd: (type: FlowNodeType, spot: FlowNodeSpot, workflow?: string) => void;

    onPaste: (spot: FlowNodeSpot, workflow?: string) => void;
    onInstantiateHere: (spot: FlowNodeSpot, workflow?: string) => void;

    onOpenWorkflow: (id: string) => void;
    onCopyWorkflow: (id: string) => void;
    workflowMoveItem: (id: string) => NonNullable<MenuProps['items']>[number];
    onDeleteWorkflow: (id: string) => void;

    selectedFlowNodeId: string | null;
    markedFlowNodeIds: Set<string>;

    drag: SpotDrag;
    flowNodePlay: (flowNode: FlowNode) => FlowNodePlayProps | null;
    flowNodeWork: (flowNode: FlowNode) => FlowNodeWorkProps | null;
    flowNodeNext: (flowNode: FlowNode) => FlowNodeNextProps | null;
    flowNodeChain: (flowNode: FlowNode) => FlowNodeChainProps | null;
    flowNodeSessions: (flowNode: FlowNode) => FlowNodeSessionLink[];

    flowNodeMenu: (flowNode: FlowNode) => FlowNodeMenuProps;
    onOpen: (flowNodeId: string) => void;
    onMark: (flowNodeId: string) => void;
    onKeyDown: (flowNode: FlowNode, event: React.KeyboardEvent<HTMLElement>) => void;

    onResize: (id: string, size: FlowNodeSize, spot: FlowNodeSpot) => void;

    onDeselect: () => void;

    onBoxStart: (additive: boolean) => void;

    onBoxChange: (flowNodeIds: string[]) => void;

    onBoxCancel: () => void;
}

/** The board: every card where somebody put it, and an arrow from each card to the one it hands on to. */
export const BoardCanvas: React.FC<BoardCanvasProps> = ({
    handle, applyLayout, boardGroup, shown, flowNodes, workflows, selectedWorkflowId,
    zoom, onZoomChange, onPlace, onAdd, onPaste, onInstantiateHere,
    onOpenWorkflow, onCopyWorkflow, workflowMoveItem, onDeleteWorkflow,
    selectedFlowNodeId, markedFlowNodeIds, drag, flowNodePlay, flowNodeWork, flowNodeNext,
    flowNodeChain, flowNodeSessions, flowNodeMenu,
    onOpen, onMark, onKeyDown, onResize, onDeselect,
    onBoxStart, onBoxChange, onBoxCancel,
}) => {
    const canvas = useRef<HTMLDivElement>(null);
    const highlights = useBoardHighlights(handle);
    const stroke = highlights ? highlights.thickness / zoom : 0;
    const workflowsById = useMemo(() => new Map(workflows.map(workflow => [workflow.id, workflow])), [workflows]);
    const roles = useMemo(() => roleValues(flowNodes), [flowNodes]);
    const needsCatalog = useMemo(() => {
        const byId = new Map(flowNodes.map(node => [node.id, node]));
        return flowNodes.some(node => node.outputType && !byId.has(node.outputType) && !hasCompleted(node)
            && successorIds(node).some(id => byId.get(id)?.type === 'ai'));
    }, [flowNodes]);
    const { schemas } = useSchemaValues(needsCatalog);

    const ids = useMemo(() => shown.map(node => node.id), [shown]);
    const { heights, ready } = useCardHeights(canvas, ids);
    const toPlace = useMemo(() => spotsToPlace(flowNodes, heights), [flowNodes, heights]);
    useEffect(() => { if (ready && toPlace.size > 0) onPlace(toPlace); }, [ready, toPlace, onPlace]);

    const cards = useMemo(() => shown.map(flowNode => ({
        flowNode,
        spot: flowNode.spot ?? toPlace.get(flowNode.id) ?? { x: 0, y: 0 },
    })), [shown, toPlace]);

    const style = boardGroup?.linkStyle ?? DEFAULT_LINK_STYLE;
    const symbolIds = cards.filter(({ flowNode }) => ['event', 'diamond'].includes(symbolKindOf(flowNode.type)))
        .map(({ flowNode }) => flowNode.id).join(',');
    const resize = useCardResize(onResize, zoom);

    const selectedCards = useMemo(() => cards.flatMap(({ flowNode, spot }) => {
        if (flowNode.id !== selectedFlowNodeId && !markedFlowNodeIds.has(flowNode.id)) return [];
        const size = cardSizeOf(flowNode.type, flowNode.size);
        return [{
            id: flowNode.id, revision: flowNode.revision ?? 1, ...spot,
            w: size.w, h: size.h ?? heights.get(flowNode.id) ?? nominalHeightOf(flowNode.type),
        }];
    }), [cards, heights, selectedFlowNodeId, markedFlowNodeIds]);
    const selection = useMemo(() => ({
        cards: selectedCards.map(c => c.id), measuredHeights: Object.fromEntries(heights),
    }), [selectedCards, heights]);
    const [layoutError, setLayoutError] = useState('');
    const saveLayout = (request: LayoutSelection | { moves: LayoutMove[] }) => {
        setLayoutError('');
        applyLayout(request, setLayoutError);
    };
    const serpentine = () => saveLayout(selection);

    const canvasPoint = (event: React.MouseEvent) => {
        const surface = canvas.current!;
        const edge = surface.getBoundingClientRect();
        return {
            x: (event.clientX - edge.left + surface.scrollLeft) / zoom - CANVAS_MARGIN,
            y: (event.clientY - edge.top + surface.scrollTop) / zoom - CANVAS_MARGIN,
        };
    };
    const stretch = useSelectionStretch(selectedCards, zoom, moves => saveLayout({ moves }));
    const overlaps = useStretchOverlaps(handle, selection, stretch.preview);
    const { offsetOf } = drag;
    const { spotOf, sizeOf } = resize;
    const boxes = useMemo(() => {
        const held = new Map<string, CardBox>();
        for (const { flowNode, spot } of cards) {
            const id = flowNode.id;
            const offset = offsetOf(id);
            const shownSpot = stretch.preview?.get(id) ?? spotOf(id) ?? spot;
            held.set(id, cardBox(flowNode, {
                x: shownSpot.x + (offset?.x ?? 0), y: shownSpot.y + (offset?.y ?? 0),
            }, heights.get(id), sizeOf(id)));
        }
        return held;
    }, [cards, heights, offsetOf, sizeOf, spotOf, stretch.preview]);
    const groupBounds = selectedCards.length >= 2
        ? selectionBounds(selectedCards.map(card => boxes.get(card.id)!)) : null;

    const visible = useMemo(() => new Map(shown.map(node => [node.id, node])), [shown]);
    const drawing = useMemo(() => ({
        linkStyle: style, flowNodes: shown,
        showStatuses: boardGroup?.showStatuses, showAgents: boardGroup?.showAgents, showSchemaLinks: boardGroup?.showSchemaLinks,
        workflows: workflows.map(workflow => ({
            id: workflow.id, name: renderNodeContext(workflow.name, { board: boardGroup, workflow, roles }),
        })),
    }), [style, shown, workflows, boardGroup, roles]);
    const links = useMemo(() => boardArrows(shown), [shown]);
    const symbols = useSymbolDetails(canvas, style === 'straight' && !links.some(link => link.label) ? '' : symbolIds);
    const { layer, sizes } = useLabelSizes(links);
    const scene = useMemo(() => boardScene(drawing, boxes, links, sizes, symbols), [drawing, boxes, links, sizes, symbols]);
    const { groups: shownWorkflows, size } = scene;
    const contentSize = stretch.extent ? {
        width: Math.max(size.width, stretch.extent.width),
        height: Math.max(size.height, stretch.extent.height),
    } : size;

    const name = (id: string) => visible.get(id)?.title || 'Untitled';
    const arrowTitle = ({ from, to, label }: BoardArrow) => {
        const node = visible.get(from)!;
        const title = `“${name(from)}” hands on to “${name(to)}”`;
        let detail = label;
        if (node.type === 'limiter') detail = LIMITER_BRANCHES[node.onSuccess.flowNodes.indexOf(to)];
        if (node.type === 'system-script') {
            const codes = node.routes?.filter(route => route.flowNode === to).map(route => route.condition);
            if (codes?.length) detail = `Exit ${codes.join(', ')}`;
            else if (!node.routes?.length && node.onSuccess.flowNodes.length === 1) detail = 'Exit 0';
        }
        return detail ? `${title} (${detail})` : title;
    };

    const copyIllustration = async () => {
        const agentLabels = new Map(Array.from(canvas.current?.querySelectorAll(`[${FLOW_NODE_AGENT_LABEL_ATTRIBUTE}]`) ?? [],
            label => [label.getAttribute(FLOW_NODE_AGENT_LABEL_ATTRIBUTE), label.textContent ?? undefined] as const));
        const snapshot = shown.map(node => {
            const context = {
                board: boardGroup, workflow: workflowsById.get(node.workflow), roles,
                get input() { return flowNodeInput({ flowNodes }, node); },
            };
            return {
                ...node, title: renderNodeContext(node.title, context),
                note: renderNodeContext(node.note, context), agentLabel: agentLabels.get(node.id),
            };
        });
        try {
            await Clipboard.setClipboard(boardMarkdown({ ...drawing, flowNodes: snapshot }, boxes));
            message.success('Board copied as Markdown. Paste it into a Markdown document.');
        } catch {
            message.error('Could not copy the board. Allow clipboard access and try again.');
        }
    };

    const aim = useRef<FlowNodeSpot>({ x: 0, y: 0 });
    const aimAt = (event: React.MouseEvent) => {
        const point = canvasPoint(event);
        aim.current = spotAt(point.x, point.y);
    };

    const box = useBoxSelect({ boxes, zoom, onStart: onBoxStart, onChange: onBoxChange, onCancel: onBoxCancel });

    const clearOnEmptyClick = (event: React.MouseEvent) => {
        if (drag.justDragged() || box.justSelected()) return;
        const at = event.target as Element | null;
        if (!canvas.current?.contains(at) || at?.closest?.('[data-flow-node-id]')) return;
        const workflowId = at?.closest?.('[data-workflow-id]')?.getAttribute('data-workflow-id');
        if (workflowId) {
            onOpenWorkflow(workflowId);
            return;
        }
        onDeselect();
    };

    const clipboardItems = (workflow?: string): NonNullable<MenuProps['items']> => [
        {
            key: 'paste',
            icon: <SnippetsOutlined />,
            label: <span data-testid="paste-here">Paste here</span>,
            onClick: () => onPaste(aim.current, workflow),
        },
        {
            key: 'instantiate-here',
            icon: <FormOutlined />,
            label: 'Instantiate here',
            onClick: () => onInstantiateHere(aim.current, workflow),
        },
    ];

    const canArrangeInSerpentine = useMemo(() => isDirectedPath(selection.cards, links), [selection.cards, links]);
    const menuSerpentine = canArrangeInSerpentine ? serpentine : undefined;
    const serpentineItems = menuSerpentine
        ? [{ key: 'serpentine', label: ARRANGE_SERPENTINE_LABEL, onClick: menuSerpentine }] : [];

    const items: MenuProps['items'] = [
        ...newFlowNodeItems('new-flow-node', type => onAdd(type, aim.current)),
        { type: 'divider' },
        { key: 'copy-markdown', icon: <CopyOutlined />, label: 'Copy visible board as Markdown',
            disabled: !shown.length || !ready, onClick: () => void copyIllustration() },
        ...clipboardItems(),
        ...serpentineItems,
    ];

    const workflowItems = ({ id }: ShownWorkflow): MenuProps['items'] => [
        ...newFlowNodeItems('new-flow-node-in-workflow', type => onAdd(type, aim.current, id)),
        { type: 'divider' },
        {
            key: 'copy-workflow',
            icon: <CopyOutlined />,
            label: 'Copy workflow as JSON',
            onClick: () => onCopyWorkflow(id),
        },
        workflowMoveItem(id),
        ...clipboardItems(id),
        ...serpentineItems,
        { type: 'divider' },
        {
            key: 'delete-workflow',
            icon: <DeleteOutlined />,
            danger: true,
            label: 'Delete workflow',
            onClick: () => onDeleteWorkflow(id),
        },
    ];

    const empty = cards.length === 0;
    return (<>
        {layoutError && <Alert type="error" role="alert" title={layoutError} showIcon
            closable={{ onClose: () => setLayoutError('') }} />}
        <ContextMenu items={items}>
            <ZoomSurface
                className={styles.board}
                ref={canvas}
                zoom={zoom}
                onZoomChange={onZoomChange}
                navigation={{ zoomLevels: BOARD_ZOOM_LEVELS }}
                contentSize={empty ? undefined : contentSize}
                onScroll={stretch.onScroll}
                overlay={empty && (
                    <div className={styles.boardEmpty}>No flow nodes to display. Right-click to add one.</div>
                )}
                data-testid="content-canvas"
                tabIndex={0}
                onKeyDown={event => {
                    const target = event.target as HTMLElement;
                    if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || event.key !== '1'
                        || !canvas.current?.contains(target) || target.isContentEditable
                        || target.closest('input, textarea, select, [role="textbox"]')) return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (!event.repeat) serpentine();
                }}
                onContextMenu={aimAt}
                onClick={clearOnEmptyClick}
                {...(!empty && { [BOARD_ATTRIBUTE]: '', ...box.boxProps })}
            >
                {shownWorkflows.map(entry => (
                    <WorkflowRect
                        key={entry.id}
                        entry={entry}
                        selected={selectedWorkflowId === entry.id}
                        dragProps={drag.dragProps(entry.id)}
                        items={workflowItems(entry)}
                        onContextMenu={aimAt}
                    />
                ))}

                <svg
                    className={styles.boardLinks}
                    width={size.width}
                    height={size.height}
                    data-testid="content-links"
                >
                    {highlights && scene.arrows.map(({ from, to, d }) => highlights.paths.get(from)?.has(to) && (
                        <path key={JSON.stringify([from, to])} d={d} data-highlight-path="" data-from={from} data-to={to}
                            fill="none" stroke="var(--board-highlight)" strokeWidth={2 + 2 * stroke}
                            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" />
                    ))}
                    <BoardArrows scene={scene} marker={ARROW_HEAD} labelsRef={layer} title={arrowTitle}
                        classes={{ boardLink: styles.boardLink, boardLinkEnds: styles.boardLinkEnds, schemaLink: styles.schemaLink }}
                        colors={{ accent: 'var(--accent)', error: 'var(--flow-node-error)', muted: 'var(--muted)', text: 'var(--text)', bg: 'var(--bg)' }}
                        mismatchHint={(arrow, stroke) => {
                            const description = arrowTitle(arrow) + '. The output and input types differ.';
                            return (
                                <Tooltip trigger={['hover', 'focus']} title={<><strong>Type mismatch</strong><br />
                                    {description} Choose the same schema on both nodes.</>}>
                                    <g role="img" tabIndex={0} aria-label={description}>{stroke}</g>
                                </Tooltip>
                            );
                        }}
                        schemaHint={({ schemaId, from, to, d }, stroke) => {
                            const description = `“${name(from)}” sends data matching “${name(schemaId)}” to “${name(to)}”.`;
                            return (
                                <Tooltip trigger={['hover', 'focus']} title={<><strong>Output schema</strong><br />{description}</>}>
                                    <g className={styles.schemaRelation} role="img" tabIndex={0} aria-label={description}>
                                        <path d={d} fill="none" stroke="transparent" strokeWidth="8" pointerEvents="stroke" />
                                        {stroke}
                                    </g>
                                </Tooltip>
                            );
                        }}
                    />
                </svg>
                {cards.map(({ flowNode, spot }) => {
                    const offset = drag.offsetOf(flowNode.id);
                    const shownSpot = stretch.preview?.get(flowNode.id) ?? resize.spotOf(flowNode.id) ?? spot;
                    const size = cardSizeOf(flowNode.type, resize.sizeOf(flowNode.id) ?? flowNode.size);
                    const target = resizeTargetOf(
                        flowNode.id, shownSpot, size, heights.get(flowNode.id), flowNode.type);
                    const selected = selectedFlowNodeId === flowNode.id || markedFlowNodeIds.has(flowNode.id);
                    const highlighted = highlights?.nodes.has(flowNode.id);
                    return (
                        <div
                            key={flowNode.id}
                            className={[
                                styles.boardCard,
                                highlighted ? styles.highlightedCard : '',
                                offset ? styles.boardCardMoving : '',
                            ].filter(Boolean).join(' ')}
                            style={{
                                left: shownSpot.x + CANVAS_MARGIN,
                                top: shownSpot.y + CANVAS_MARGIN,
                                width: size.w,
                                height: size.h ?? undefined,
                                outlineWidth: highlighted ? stroke : undefined,
                                transform: offset ? `translate(${offset.x}px, ${offset.y}px)` : undefined,
                            }}
                            data-testid="content-card"
                            data-flow-node={flowNode.id}
                        >
                            <FlowNodeCard
                                flowNode={flowNode}
                                board={{ flowNodes }}
                                schemas={schemas}
                                boardGroup={boardGroup}
                                workflow={workflowsById.get(flowNode.workflow)}
                                roles={roles}
                                next={flowNodeNext(flowNode)}
                                chain={flowNodeChain(flowNode)}
                                selected={selected}
                                play={flowNodePlay(flowNode)}
                                work={flowNodeWork(flowNode)}
                                menu={{ ...flowNodeMenu(flowNode), onSerpentine: menuSerpentine }}
                                sessions={flowNodeSessions(flowNode)}
                                onOpen={() => onOpen(flowNode.id)}
                                onMark={() => onMark(flowNode.id)}
                                onKeyDown={event => onKeyDown(flowNode, event)}
                                cardClass={size.h === null ? undefined : styles.cardSized}
                                dragProps={drag.dragProps(flowNode.id)}
                            />
                            {selected && !groupBounds && <CardResizeEdges resize={resize} target={target} />}
                        </div>
                    );
                })}
                {overlaps.map(({ kind, a, b, intersection: rect }) => (
                    <div key={`${kind}:${a}:${b}`} className={styles.stretchOverlap}
                        aria-label={`Chevauchement ${a} / ${b}`} role="img"
                        style={{ left: rect.x + CANVAS_MARGIN, top: rect.y + CANVAS_MARGIN, width: rect.w, height: rect.h }} />
                ))}
                {groupBounds && (
                    <div className={styles.selectionBounds} data-testid="selection-bounds"
                        style={{ left: groupBounds.x, top: groupBounds.y, width: groupBounds.w, height: groupBounds.h }}>
                        {stretchHandles.map(edge => (
                            <span key={edge} data-stretch={edge} className={styles.stretchHandle}
                                {...stretch.handleProps(edge)} onClick={event => event.stopPropagation()} />
                        ))}
                    </div>
                )}
                {box.rect && (
                    <div
                        className={styles.boxSelect}
                        style={{
                            left: box.rect.x,
                            top: box.rect.y,
                            width: box.rect.w,
                            height: box.rect.h,
                        }}
                        data-testid="box-select-rect"
                        aria-hidden="true"
                    />
                )}
            </ZoomSurface>
        </ContextMenu>
    </>);
};

/** The four edges of a selected card, each changing the dimension it faces. */
const RESIZE_EDGES: ResizeEdge[] = ['top', 'right', 'bottom', 'left'];

const EDGE_CLASS: Record<ResizeEdge, string> = {
    top: styles.resizeEdgeTop,
    right: styles.resizeEdgeRight,
    bottom: styles.resizeEdgeBottom,
    left: styles.resizeEdgeLeft,
};

const resizeTargetOf = (
    id: string, spot: FlowNodeSpot, size: { w: number; h: number | null },
    measuredHeight: number | undefined, type: FlowNodeType,
): ResizeTarget => ({
    id,
    spot,
    size: { w: size.w, ...(size.h === null ? {} : { h: size.h }) },
    height: size.h ?? measuredHeight ?? nominalHeightOf(type),
    minWidth: minSizeOf(type).w,
    minHeight: minSizeOf(type).h,
});

const CardResizeEdges: React.FC<{ resize: CardResize; target: ResizeTarget }> = ({ resize, target }) => (
    <>
        {RESIZE_EDGES.map(edge => (
            <span
                key={edge}
                className={[
                    styles.resizeEdge,
                    EDGE_CLASS[edge],
                    resize.resizing?.id === target.id && resize.resizing.edge === edge
                        ? styles.resizeEdgeActive : '',
                ].filter(Boolean).join(' ')}
                data-testid="card-resize-edge"
                data-edge={edge}
                {...resize.resizeProps(target, edge)}
                onClick={event => event.stopPropagation()}
            />
        ))}
    </>
);

type RectangleDragProps = ReturnType<SpotDrag['dragProps']>;

/** One workflow's rectangle: the bounds its members are drawn in, with the label naming it. */
const WorkflowRect: React.FC<{
    entry: ShownWorkflow;
    selected: boolean;
    dragProps: RectangleDragProps;
    items: MenuProps['items'];
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => void;
}> = ({ entry, selected, dragProps, items, onContextMenu }) => {
    const { onPointerDown, ...carried } = dragProps;
    return (
        <ContextMenu items={items}>
            <div
                className={[
                    styles.workflowRect,
                    selected ? styles.workflowRectSelected : '',
                ].filter(Boolean).join(' ')}
                style={{
                    left: entry.rect.x,
                    top: entry.rect.y,
                    width: entry.rect.w,
                    height: entry.rect.h,
                }}
                data-testid="content-workflow"
                data-workflow-id={entry.id}
                onContextMenu={onContextMenu}
                onPointerDown={event => {
                    if ((event.target as Element | null)?.closest?.('[data-flow-node-id]')) return;
                    onPointerDown(event);
                }}
                {...carried}
            >
                <div className={styles.workflowLabel} data-testid="content-workflow-label">
                    {entry.name || 'Untitled'}
                </div>
            </div>
        </ContextMenu>
    );
};
