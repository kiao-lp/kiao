import { useEffect, useId, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { kiaoAntTheme, kiaoDiagramPalette, type KiaoTheme } from 'kiao-style';
import {
    BoardArrows, BranchGlyph, KiaoReadyGlyph, RoleGlyph, isStartEvent, CARD_ICONS, STATUS_ICONS, STATUS_LABELS, FLOW_NODE_TYPE_LABELS,
    boardArrows, boardScene, cardBox, readDrawing, spotsToPlace, isDisplay, isTerminalEvent, limiterFontSize,
    DIAMOND_SIDE, DIAMOND_WRAP_HEIGHT, EVENT_DIAMETER, EVENT_WRAP_HEIGHT,
    type BoardDisplay, type BoardScene, type DrawingNode, type CardBox,
} from '@kiao-dashboard-kit/board-drawing';
import type { IconDefinition } from '@ant-design/icons-svg/es/types';

function Icon({ icon, size, x = 0 }: { icon: IconDefinition; size: number; x?: number }) {
    const data = icon.icon;
    if (typeof data === 'function') return null;
    return <svg x={x - size / 2} y={-size / 2} width={size} height={size}
        viewBox={data.attrs.viewBox} fill="currentColor" aria-hidden="true">
        {data.children?.map(({ attrs }, i) => <path key={i} d={attrs.d} />)}
    </svg>;
}

function Mark({ node }: { node: DrawingNode }) {
    switch (node.type) {
        case 'kiao-ready':
            return <g transform="translate(-16 -16)"><KiaoReadyGlyph enabled={node.enabled} /></g>;
        case 'gateway':
        case 'exclusive-gateway':
            return <g transform="translate(-18 -18)"><BranchGlyph size={36} cross={node.type === 'exclusive-gateway'} /></g>;
        case 'limiter': {
            const digits = String(node.remainingPasses);
            return <text textAnchor="middle" dominantBaseline="central" fill="currentColor"
                fontWeight="700" fontSize={limiterFontSize(digits)}>{digits}</text>;
        }
        case 'role':
            return node.roleKind === 'agent' ? <Icon icon={CARD_ICONS.ai} size={54} />
                : <g transform="translate(-27 -27)"><RoleGlyph size={54} /></g>;
        case 'hybrid':
            return <><Icon icon={CARD_ICONS.human} size={12} x={-6} /><Icon icon={CARD_ICONS.ai} size={12} x={6} /></>;
        default: {
            const icon = node.type === 'end' || node.type === 'note' ? undefined : CARD_ICONS[node.type];
            return icon && <Icon icon={icon} size={['start', 'shutdown', 'scheduler', 'harness-usage'].includes(node.type) ? 32 : 16} />;
        }
    }
}

function boardPalette(theme: KiaoTheme) {
    const palette = kiaoDiagramPalette(theme);
    const token = kiaoAntTheme(theme).token;
    const root = typeof document === 'undefined' ? undefined : document.documentElement;
    const css = root?.dataset.theme === theme ? getComputedStyle(root) : undefined;
    const color = (name: string, fallback: string) => css?.getPropertyValue('--' + name).trim() || fallback;
    return {
        font: token?.fontFamily ?? 'system-ui, sans-serif',
        bg: palette.pageBg, group: palette.groupBg, card: color('card-resting-fill', palette.boxFill),
        text: color('text', palette.boxText), accent: color('accent', palette.accent), muted: color('muted', palette.boxBorder),
        error: color('flow-node-error', token?.colorError ?? palette.accent),
        border: color('border', palette.boxBorder), status: (status: string) => color('flow-node-' + status, palette.accent),
    };
}

type Palette = ReturnType<typeof boardPalette>;

/** A static export can run before any preview is mounted. Measure the same SVG text independently of zoom. */
function measureLabels(links: { label?: string }[], font: string) {
    const sizes = new Map<string, { w: number; h: number }>();
    if (typeof document === 'undefined' || !links.some(link => link.label)) return sizes;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none';
    svg.setAttribute('font-family', font);
    svg.setAttribute('font-size', '14');
    svg.setAttribute('font-weight', '600');
    for (const { label } of links) {
        if (!label) continue;
        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.textContent = label;
        svg.append(text);
    }
    document.body.append(svg);
    try {
        for (const text of svg.querySelectorAll('text')) {
            const box = text.getBBox?.();
            if (box?.width && box.height) sizes.set(text.textContent!, { w: box.width, h: box.height });
        }
        return sizes;
    } finally { svg.remove(); }
}

function layout(source: string, theme: KiaoTheme) {
    const board = readDrawing(source);
    const colors = boardPalette(theme);
    const unplaced = spotsToPlace(board.flowNodes);
    const boxes = new Map(board.flowNodes.map(node => {
        const box = cardBox(node, node.spot ?? unplaced.get(node.id)!);
        // A measured natural height can be smaller than the minimum for an interactive resize.
        if (node.size?.h) box.h = node.size.h;
        return [node.id, box];
    }));
    const links = boardArrows(board.flowNodes);
    const sizes = measureLabels(links, colors.font);
    const scene = boardScene(board, boxes, links, sizes);
    return { board, colors, scene, sizes, measure: textMeasure(colors.font) };
}

type Measure = (s: string, size?: number, weight?: number) => number;

/** Record widths in the SVG so a viewer with different fonts keeps the line breaks and spacing. */
function textMeasure(family: string): Measure {
    const context = typeof CanvasRenderingContext2D !== 'undefined' && document.createElement('canvas').getContext('2d');
    if (!context) return (s, size = 16) => Array.from(s).length * size / 2;
    let font = '';
    return (s, size = 16, weight = 400) => {
        const next = `${weight} ${size}px ${family}`;
        if (font !== next) context.font = font = next;
        return context.measureText(s).width;
    };
}

function lines(text: string, width: number, indent: number, height: number, measure: Measure) {
    const rows: string[] = [];
    const limit = Math.max(1, Math.floor(height / 22));
    let line = '';
    for (const character of text.trim()) {
        const available = width - (rows.length ? 0 : indent);
        const newline = character === '\n';
        if (newline || measure(line + character) > available) {
            if (rows.length === limit - 1) {
                const letters = Array.from(line);
                while (letters.length && measure(letters.join('') + '…') > available) letters.pop();
                return [...rows, letters.join('').trimEnd() + '…'];
            }
            const space = line.lastIndexOf(' ');
            const at = newline || space < 1 || character === ' ' ? line.length : space;
            rows.push(line.slice(0, at));
            line = (line.slice(at) + character).trimStart();
        } else {
            line += character;
        }
    }
    if (line) rows.push(line);
    return rows;
}

function Card({ node, geometry, colors, measure, display }: {
    node: DrawingNode; geometry: BoardScene['nodes'][number]; colors: Palette; measure: Measure; display: BoardDisplay;
}) {
    const { box, shape } = geometry;
    const { x, y, w, h } = box;
    const { type, title } = node;
    const note = type === 'note';
    const status = display.showStatuses !== false && !isDisplay(type);
    const agent = display.showAgents !== false && type === 'ai' ? node.agentLabel?.trim() : undefined;
    const disabled = type === 'kiao-ready' && !node.enabled;
    const ring = status && !disabled ? colors.status(node.status) : colors.muted;
    const rect = shape === 'rect';
    const diamond = shape === 'diamond';
    const row = rect ? 0 : diamond ? DIAMOND_WRAP_HEIGHT : EVENT_WRAP_HEIGHT;
    const caption = note ? node.note || 'Empty note'
        : type === 'scheduler' ? ''
        : title || (rect ? 'Untitled' : isStartEvent(type) || type === 'end' ? FLOW_NODE_TYPE_LABELS[type] : '');
    const tooltip = [
        FLOW_NODE_TYPE_LABELS[type],
        type === 'kiao-ready' && (disabled ? 'Disabled' : 'Enabled'),
        caption !== FLOW_NODE_TYPE_LABELS[type] && caption,
        status && STATUS_LABELS[node.status],
        agent,
    ].filter(Boolean).join(' · ');
    const label = lines(caption, w - 16, rect && !note ? 24 : 0, h - row - (rect && (status || agent) ? 24 : 5), measure);
    const labelY = Math.min(h - 11, 44 + (label.length - 1) * 22);
    const statusLine = status && rect && h >= 43;
    const statusText = STATUS_LABELS[node.status];
    const statusWidth = statusLine ? measure(statusText, 12) : 0;
    const agentX = statusLine ? 31 + statusWidth : 8;
    const agentText = agent && h >= 43 ? lines(agent, w - agentX - 8, 0, 22, text => measure(text, 12))[0] : undefined;
    return (
        <g data-card={node.id} data-type={type} data-shape={shape} transform={`translate(${x} ${y})`}>
            <title>{tooltip}</title>
            {rect ? <>
                <rect width={w} height={h} rx={8} fill={colors.card} stroke={ring} strokeWidth={1} />
                {!note && <g transform="translate(16 17)" color={colors.muted}><Mark node={node} /></g>}
            </> : <g transform={`translate(${w / 2} ${row / 2})`} color={colors.muted}>
                {diamond && <rect x={1 - DIAMOND_SIDE / 2} y={1 - DIAMOND_SIDE / 2}
                    width={DIAMOND_SIDE - 2} height={DIAMOND_SIDE - 2} transform="rotate(45)"
                    stroke={ring} strokeWidth={2} fill={colors.card} />}
                {shape === 'event' && <circle r={EVENT_DIAMETER / 2 - (isTerminalEvent(type) ? 2 : 1)}
                    fill={colors.card} stroke={ring} strokeDasharray={disabled ? '5 4' : undefined} strokeWidth={isTerminalEvent(type) ? 4 : 2} />}
                <Mark node={node} />
            </g>}
            {label.map((line, i) => (
                <text key={i} x={rect ? (!note && !i ? 32 : 8) : w / 2} textAnchor={rect ? 'start' : 'middle'}
                    textLength={measure(line) || undefined} lengthAdjust="spacingAndGlyphs"
                    y={row + (rect ? 23 : 17) + 22 * i}>{line}</text>
            ))}
            {statusLine && <g transform={`translate(13 ${labelY})`} color={ring}>
                <Icon icon={STATUS_ICONS[node.status]} size={12} />
                <text x={10} y={4} fontSize={12} fill={ring} lengthAdjust="spacingAndGlyphs"
                    textLength={statusWidth}>{statusText}</text>
            </g>}
            {agentText && <text x={agentX} y={labelY + 4} fontSize={12} fill={colors.muted}
                textLength={measure(agentText, 12)} lengthAdjust="spacingAndGlyphs">{agentText}</text>}
        </g>
    );
}

function frame(rect: CardBox) {
    return { x: rect.x, y: rect.y, width: rect.w, height: rect.h };
}

function Illustration({ picture, marker }: { picture: ReturnType<typeof layout>; marker: string }) {
    const { board, colors, scene, sizes, measure } = picture;
    const headingWidth = (s: string) => measure(s, 13, 600);
    const { view } = scene;
    return <svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Hybridflow board" data-hybridflow=""
        width={view.w} height={view.h} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        fontFamily={colors.font} fontSize={16} fill={colors.text}>
        <rect {...frame(view)} fill={colors.bg} />
        {scene.groups.map(({ id, name, rect }) => {
            const heading = lines(name.trim() || 'Untitled', rect.w - 24, 0, 22, headingWidth)[0];
            return <g key={id} data-workflow={id}>
                <rect {...frame(rect)} rx={8} fill={colors.group} stroke={colors.border} strokeWidth={1} strokeDasharray="3 3" />
                <text x={rect.x + 12} y={rect.y + 20} fontSize={13} fontWeight={600} fill={colors.muted}
                    textLength={headingWidth(heading)} lengthAdjust="spacingAndGlyphs">{heading}</text>
            </g>;
        })}
        <BoardArrows scene={scene} marker={marker} colors={colors} labelSizes={sizes} />
        {board.flowNodes.map((node, i) => (
            <Card key={node.id} node={node} geometry={scene.nodes[i]} colors={colors} measure={measure} display={board} />
        ))}
    </svg>;
}

export async function renderSvg(code: string, theme: KiaoTheme) {
    if (typeof document !== 'undefined') await document.fonts?.ready;
    return renderToStaticMarkup(<Illustration picture={layout(code, theme)} marker="hybridflow-arrow" />);
}

export default function Hybridflow({ children, theme }: { children: string; theme: KiaoTheme }) {
    const marker = useId();
    const [picture, setPicture] = useState<ReturnType<typeof layout> | string>();
    useEffect(() => {
        const draw = () => {
            try { setPicture(layout(children, theme)); }
            catch (error) { setPicture((error as Error).message); }
        };
        draw();
        document.fonts?.addEventListener('loadingdone', draw);
        return () => document.fonts?.removeEventListener('loadingdone', draw);
    }, [children, theme]);
    if (!picture) return null;
    return typeof picture === 'string' ? <div role="alert">{picture}</div>
        : <Illustration picture={picture} marker={marker} />;
}
