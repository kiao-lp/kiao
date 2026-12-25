import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, type MenuProps } from 'antd';
import {
    BranchesOutlined, CaretRightOutlined, CodeOutlined, CopyOutlined, DeleteOutlined, DashboardOutlined, FieldTimeOutlined, GroupOutlined,
    FormOutlined, PlayCircleOutlined, PullRequestOutlined, PoweroffOutlined, SnippetsOutlined, UserOutlined,
} from '@ant-design/icons';
import { ContextMenu, ZoomSurface } from '@kiao-dashboard-core';
import { BOARD_ZOOM_LEVELS } from '../BoardControls-ctx';
import { FlowNode, Workflow } from '../boardContent';
import {
    CANVAS_MARGIN, canvasSize, CardBox, cardSizeOf,
    minSizeOf, nominalHeightOf, spotsToPlace, symbolKindOf,
} from '../boardSpots';
import { DEFAULT_LINK_STYLE } from '../boardLinkStyle';
import { ARRANGE_SERPENTINE_LABEL } from '../constants';
import { routeLinks, routingNode } from '../linkRouting/routeLinks';
import { placeLabels } from '../linkRouting/labels';
import { useLabelSizes } from '../linkRouting/useLabelSizes';
import { branchLabel } from '../branchLabels';
import { useSymbolDetails } from '../linkRouting/useSymbolDetails';
import { BOARD_ATTRIBUTE } from '../boardDom';
import { spotAt, FlowNodeSpot } from '../flowNodeSpot';
import { FlowNodeSize } from '../flowNodeSize';
import { LIMITER_BRANCHES } from '../flowNodeLimiter';
import { carriesChat } from '../flowNodeSuccess';
import { FLOW_NODE_TYPE_ORDER, FlowNodeType, PARALLEL_GATEWAY } from '../flowNodeType';
import type { BoardGroup, LayoutMove, LayoutSelection } from '../service/types';
import { renderNodeContext, roleValues } from '../nodeContext';
import { selectionBounds, stretchHandles } from '../selectionStretch';
import { useSelectionStretch } from '../useSelectionStretch';
import { useStretchOverlaps } from '../useStretchOverlaps';
import { useCardHeights } from '../useCardHeights';
import { SpotDrag } from '../useSpotDrag';
import { workflowRectOf, WORKFLOW_PAD_TOP } from '../workflowBounds';
import type { WorkflowRect as WorkflowBounds } from '../workflowBounds';
import { useBoxSelect } from '../useBoxSelect';
import { CardResize, ResizeEdge, ResizeTarget, useCardResize } from '../useCardResize';
import {
    FlowNodeCard, BranchGlyph, RoleGlyph,
    type FlowNodeChainProps, type FlowNodeMenuProps, type FlowNodeNextProps, type FlowNodePlayProps,
    type FlowNodeSessionLink, type FlowNodeWorkProps,
} from './FlowNodeCard';
import styles from '../Hybridflow.module.css';

/** The id the arrowhead is defined under. */
const ARROW_HEAD = 'board-arrow-head';

/** Creation labels for the canvas menu. */
const NEW_LABEL: Record<FlowNodeType, string> = {
    ai: 'New AI node',
    human: 'New Human node',
    'system-script': 'New Script',
    start: 'New Start',
    shutdown: 'New Shutdown',
    scheduler: 'New Scheduler',
    'harness-usage': 'New Harness usage',
    'bitbucket-pr-status': 'New Bitbucket PR Status',
    'bitbucket-commit-status': 'New Bitbucket Commit Status',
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
    'system-script': <CodeOutlined />,
    start: <CaretRightOutlined />,
    shutdown: <PoweroffOutlined />,
    scheduler: <FieldTimeOutlined />,
    'harness-usage': <DashboardOutlined />,
    'bitbucket-pr-status': <PullRequestOutlined />,
    'bitbucket-commit-status': <BranchesOutlined />,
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

/** One arrow, ready to draw: where it runs, and what it says. */
interface Arrow {
    from: string;
    to: string;
    label?: string;

    carries: boolean;
    title: string;
}

/** Match the layout planner's path check on links between selected cards. */
function isDirectedPath(cardIds: readonly string[], links: readonly Arrow[]): boolean {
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

/** One rectangle the canvas draws: a workflow with the members on screen to draw round. */
interface ShownWorkflow {
    id: string;
    name: string;
    rect: WorkflowBounds;
}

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
    const workflowsById = useMemo(() => new Map(workflows.map(workflow => [workflow.id, workflow])), [workflows]);
    const roles = useMemo(() => roleValues(flowNodes), [flowNodes]);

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
    const stretch = useSelectionStretch(selectedCards, canvasPoint, moves => saveLayout({ moves }));
    const overlaps = useStretchOverlaps(handle, selection, stretch.preview);
    const { offsetOf } = drag;
    const { spotOf, sizeOf } = resize;
    const boxes = useMemo(() => {
        const held = new Map<string, CardBox>();
        for (const { flowNode, spot } of cards) {
            const id = flowNode.id;
            const offset = offsetOf(id);
            const shownSpot = stretch.preview?.get(id) ?? spotOf(id) ?? spot;
            const own = cardSizeOf(flowNode.type, sizeOf(id) ?? flowNode.size);
            held.set(id, {
                x: shownSpot.x + CANVAS_MARGIN + (offset?.x ?? 0),
                y: shownSpot.y + CANVAS_MARGIN + (offset?.y ?? 0),
                w: own.w, h: own.h ?? heights.get(id) ?? nominalHeightOf(flowNode.type),
            });
        }
        return held;
    }, [cards, heights, offsetOf, sizeOf, spotOf, stretch.preview]);
    const groupBounds = selectedCards.length >= 2
        ? selectionBounds(selectedCards.map(card => boxes.get(card.id)!)) : null;

    const shownWorkflows = useMemo((): ShownWorkflow[] => {
        const members = new Map<string, CardBox[]>();
        for (const { flowNode } of cards) {
            const box = boxes.get(flowNode.id);
            if (!flowNode.workflow || !box) continue;
            const rectangles = members.get(flowNode.workflow);
            if (rectangles) rectangles.push(box);
            else members.set(flowNode.workflow, [box]);
        }
        const out: ShownWorkflow[] = [];
        for (const [id, rectangles] of members) {
            const workflow = workflowsById.get(id);
            const rect = workflowRectOf(rectangles);
            if (workflow && rect) {
                out.push({ id, name: renderNodeContext(workflow.name, { board: boardGroup, workflow, roles }), rect });
            }
        }
        return out;
    }, [cards, boxes, workflowsById, roles, boardGroup]);

    const links = useMemo((): Arrow[] => {
        const titles = new Map(cards.map(({ flowNode }) => [flowNode.id, flowNode.title || 'Untitled']));
        const arrowOf = (id: string, next: string, carries: boolean, branch?: string, label?: string): Arrow[] => {
            if (!titles.has(next)) return [];
            const title = `“${titles.get(id)}” hands on to “${titles.get(next)}”`;
            const detail = branch ?? label;
            return [{
                from: id,
                to: next,
                carries,
                label,
                title: detail ? `${title} (${detail})` : title,
            }];
        };
        return cards.flatMap(({ flowNode }) => {
            const { onSuccess } = flowNode;
            const carries = carriesChat(onSuccess);
            const branchTitle = (next: string, index: number) => {
                if (flowNode.type === 'limiter') return LIMITER_BRANCHES[index];
                if (flowNode.type !== 'system-script') return undefined;
                const codes = flowNode.routes?.filter(route => route.flowNode === next).map(route => route.condition);
                if (codes?.length) return `Exit ${codes.join(', ')}`;
                return !flowNode.routes?.length && onSuccess.flowNodes.length === 1 ? 'Exit 0' : undefined;
            };
            return [
                ...arrowOf(flowNode.id, onSuccess.flowNode, carries),
                ...onSuccess.flowNodes.flatMap((next, index) =>
                    arrowOf(flowNode.id, next, carries, branchTitle(next, index), branchLabel(flowNode, index))),
            ];
        });
    }, [cards]);
    const symbols = useSymbolDetails(canvas, style === 'straight' && !links.some(link => link.label) ? '' : symbolIds);
    const nodes = useMemo(() => cards.map(({ flowNode }) => routingNode(flowNode.id, boxes.get(flowNode.id)!,
        symbolKindOf(flowNode.type), symbols.get(flowNode.id))), [boxes, cards, symbols]);
    const arrows = useMemo(() => routeLinks(nodes, links, style), [nodes, links, style]);
    const { layer, sizes } = useLabelSizes(arrows);
    const labels = useMemo(() => placeLabels(arrows, nodes, sizes,
        shownWorkflows.map(({ rect }) => ({ ...rect, h: WORKFLOW_PAD_TOP }))), [arrows, nodes, sizes, shownWorkflows]);

    const size = useMemo(
        () => canvasSize([...boxes.values(), ...shownWorkflows.map(entry => entry.rect),
            ...arrows.map(link => link.bounds), ...labels.map(label => label.bounds)]),
        [arrows, boxes, labels, shownWorkflows]);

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
                contentSize={empty ? undefined : size}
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
                    aria-hidden="true"
                    data-testid="content-links"
                >
                    <defs>
                        <marker
                            id={ARROW_HEAD}
                            viewBox="0 0 10 10"
                            refX="9"
                            refY="5"
                            markerUnits="userSpaceOnUse"
                            markerWidth="11"
                            markerHeight="11"
                            orient="auto"
                        >
                            <path d="M 0 0 L 10 5 L 0 10 z" />
                        </marker>
                    </defs>
                    {arrows.map(arrow => (
                        <path
                            key={`${arrow.from} ${arrow.to}`}
                            className={arrow.carries ? styles.boardLink : styles.boardLinkEnds}
                            d={arrow.d}
                            fill="none"
                            markerEnd={`url(#${ARROW_HEAD})`}
                            data-testid="content-link"
                            data-from={arrow.from}
                            data-to={arrow.to}
                        >
                            <title>{arrow.title}</title>
                        </path>
                    ))}
                    <g ref={layer} className={styles.branchLabels} textAnchor="middle">
                        {labels.map(({ from, to, text, origin, angle }) => (
                            <text
                                key={`${from} ${to}`}
                                data-testid="branch-label"
                                data-from={from}
                                data-to={to}
                                dominantBaseline="central"
                                transform={`translate(${origin.x} ${origin.y}) rotate(${angle})`}
                            >{text}</text>
                        ))}
                    </g>
                </svg>
                {cards.map(({ flowNode, spot }) => {
                    const offset = drag.offsetOf(flowNode.id);
                    const shownSpot = stretch.preview?.get(flowNode.id) ?? resize.spotOf(flowNode.id) ?? spot;
                    const size = cardSizeOf(flowNode.type, resize.sizeOf(flowNode.id) ?? flowNode.size);
                    const target = resizeTargetOf(
                        flowNode.id, shownSpot, size, heights.get(flowNode.id), flowNode.type);
                    const selected = selectedFlowNodeId === flowNode.id || markedFlowNodeIds.has(flowNode.id);
                    return (
                        <div
                            key={flowNode.id}
                            className={[
                                styles.boardCard,
                                offset ? styles.boardCardMoving : '',
                            ].filter(Boolean).join(' ')}
                            style={{
                                left: shownSpot.x + CANVAS_MARGIN,
                                top: shownSpot.y + CANVAS_MARGIN,
                                width: size.w,
                                height: size.h ?? undefined,
                                transform: offset ? `translate(${offset.x}px, ${offset.y}px)` : undefined,
                            }}
                            data-testid="content-card"
                            data-flow-node={flowNode.id}
                        >
                            <FlowNodeCard
                                flowNode={flowNode}
                                board={{ flowNodes }}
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
