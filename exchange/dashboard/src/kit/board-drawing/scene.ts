import { CANVAS_MARGIN, cardSizeOf, canvasSize, nominalHeightOf, symbolKindOf,
    DIAMOND_WRAP_HEIGHT, EVENT_WRAP_HEIGHT, type CardBox } from './boardSpots';
import { branchLabel } from './branchLabels';
import { isSchemaValue, type BoardDrawing, type DrawingNode } from './drawing';
import { isTerminalEvent, joins } from './flowNodeType';
import type { FlowNodeSpot } from './flowNodeSpot';
import type { FlowNodeSize } from './flowNodeSize';
import { workflowRectOf, WORKFLOW_PAD_TOP } from './workflowBounds';
import { routeLinks, routingNode } from './linkRouting/routeLinks';
import { routeSchemaLinks } from './linkRouting/schemaLinks';
import { placeLabels, type LabelSize } from './linkRouting/labels';
import { canvasPixel, type SymbolDetails } from './linkRouting/geometry';

export function cardBox(node: DrawingNode, spot: FlowNodeSpot, measured?: number, size?: FlowNodeSize | null): CardBox {
    const own = cardSizeOf(node.type, size ?? node.size);
    return {
        x: spot.x + CANVAS_MARGIN, y: spot.y + CANVAS_MARGIN,
        w: own.w, h: own.h ?? measured ?? nominalHeightOf(node.type),
    };
}

export interface BoardArrow {
    from: string;
    to: string;
    label?: string;
    schemaId?: string;
    typeMismatch?: boolean;
    carries: boolean;
}

export function boardArrows(flowNodes: DrawingNode[]): BoardArrow[] {
    const visible = new Map(flowNodes.map(node => [node.id, node]));
    return flowNodes.flatMap(node => {
        const { flowNode, flowNodes, mode } = node.onSuccess;
        const schema = node.outputType && visible.get(node.outputType);
        const schemaId = schema && isSchemaValue(schema) ? schema.id : undefined;
        const targets = flowNode ? [flowNode] : flowNodes;
        return targets.flatMap((to, index) => {
            const target = visible.get(to);
            if (!target) return [];
            const typeMismatch = !!node.outputType && !!target.inputType && node.outputType !== target.inputType;
            return [{ from: node.id, to, carries: mode === 'continue', schemaId, label: branchLabel(node, index), typeMismatch }];
        });
    });
}

function frames({ flowNodes, workflows }: BoardDrawing, boxes: ReadonlyMap<string, CardBox>) {
    const groups = new Map(workflows.map(group => [group.id, group]));
    const members = new Map<string, CardBox[]>();
    for (const node of flowNodes) {
        if (!node.workflow) continue;
        const rectangles = members.get(node.workflow) ?? [];
        rectangles.push(boxes.get(node.id)!);
        members.set(node.workflow, rectangles);
    }
    return Array.from(members).flatMap(([id, rectangles]) => {
        const group = groups.get(id);
        const rect = workflowRectOf(rectangles);
        return group && rect ? [{ id, name: group.name, rect }] : [];
    });
}

export const EVENT_DIAMETER = 54;
export const DIAMOND_SIDE = 50;

/** The illustration reserves the same space for the ports as the board, without drawing controls. */
function symbolDetails(node: DrawingNode, box: CardBox): SymbolDetails | undefined {
    const kind = symbolKindOf(node.type);
    if (kind !== 'event' && kind !== 'diamond') return;
    const diamond = kind === 'diamond';
    const d = diamond ? Math.SQRT2 * DIAMOND_SIDE : EVENT_DIAMETER;
    const row = diamond ? DIAMOND_WRAP_HEIGHT : EVENT_WRAP_HEIGHT;
    const controls: SymbolDetails['controls'] = [];
    if (!isTerminalEvent(node.type)) {
        controls.push({ x: diamond ? 28 : d / 2 - 8, y: row / 2 - 8, w: 16, h: 16, connector: true });
        if (!joins(node.type)) controls.push({ x: diamond ? -55 : -d / 2 - 9, y: row / 2 - 9, w: 18, h: 18, connector: false });
    }
    const width = Math.min(box.w, (node.title.length || 5) * 8);
    return {
        glyph: { x: canvasPixel(-d / 2), y: canvasPixel((row - d) / 2), w: canvasPixel(d), h: canvasPixel(d) },
        label: { x: -width / 2, y: row, w: width, h: Math.max(0, box.h - row - 8) },
        controls,
    };
}

/** Layout in board coordinates. Live measurements take precedence over intrinsic symbol geometry. */
export function boardScene(
    board: BoardDrawing, boxes: ReadonlyMap<string, CardBox>, links: BoardArrow[],
    sizes: Map<string, LabelSize>, symbols?: ReadonlyMap<string, SymbolDetails>,
) {
    const groups = frames(board, boxes);
    const nodes = board.flowNodes.map(node => {
        const box = boxes.get(node.id)!;
        return routingNode(node.id, box, symbolKindOf(node.type),
            symbols ? symbols.get(node.id) : symbolDetails(node, box));
    });
    const arrows = routeLinks(nodes, links, board.linkStyle);
    const headers = groups.map(({ rect }) => ({ ...rect, h: WORKFLOW_PAD_TOP }));
    const labels = placeLabels(arrows, nodes, sizes, headers);
    const schemaLinks = board.showSchemaLinks === false ? [] : routeSchemaLinks(nodes, arrows, board.linkStyle,
        [...headers, ...labels.map(label => label.bounds)]);
    const extents = [...boxes.values(), ...groups.map(entry => entry.rect),
        ...arrows.map(link => link.bounds), ...labels.map(label => label.bounds), ...schemaLinks.map(link => link.bounds)];
    const size = canvasSize(extents);
    const left = extents.reduce((min, box) => Math.min(min, box.x - CANVAS_MARGIN), extents.length ? Infinity : 0);
    const top = extents.reduce((min, box) => Math.min(min, box.y - CANVAS_MARGIN), extents.length ? Infinity : 0);
    const view = { x: left, y: top, w: Math.ceil(size.width - left), h: Math.ceil(size.height - top) };
    return { groups, nodes, arrows, labels, schemaLinks, size, view };
}

export type BoardScene = ReturnType<typeof boardScene>;
