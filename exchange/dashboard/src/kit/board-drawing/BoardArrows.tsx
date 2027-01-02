import type { ReactNode, Ref } from 'react';
import type { BoardScene, BoardArrow } from './scene';

interface ArrowProps {
    scene: BoardScene;
    marker: string;
    colors: { accent: string; error: string; muted: string; text: string; bg: string };
    labelsRef?: Ref<SVGGElement>;
    labelSizes?: ReadonlyMap<string, { w: number }>;
    title?: (arrow: BoardArrow) => string;
    classes?: { boardLink: string; boardLinkEnds: string; schemaLink: string };
    mismatchHint?: (arrow: BoardArrow, stroke: ReactNode) => ReactNode;
    schemaHint?: (link: BoardScene['schemaLinks'][number], stroke: ReactNode) => ReactNode;
}

export function BoardArrows({ scene, marker, colors, labelsRef, labelSizes, title, classes, mismatchHint, schemaHint }: ArrowProps) {
    const arrowhead = (id: string, fill: string) => (
        <marker id={id} viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse"
            markerWidth="11" markerHeight="11" orient="auto">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={fill} />
        </marker>
    );
    const errorMarker = marker + '-error';
    return <>
        <defs>
            {arrowhead(marker, colors.accent)}
            {scene.arrows.some(arrow => arrow.typeMismatch) && arrowhead(errorMarker, colors.error)}
        </defs>
        {scene.schemaLinks.map(link => {
            const { schemaId, from, to, d, points } = link;
            const junction = points.at(-1)!;
            const stroke = <>
                <path d={d} fill="none" stroke={colors.muted} strokeWidth="1.35" strokeLinecap="round"
                    strokeDasharray="0.4 4" className={classes?.schemaLink} data-testid="schema-link"
                    data-schema={schemaId} data-from={from} data-to={to} />
                <circle cx={junction.x} cy={junction.y} r="2.6" fill={colors.accent} />
            </>;
            return <g key={JSON.stringify([schemaId, from, to])}>{schemaHint ? schemaHint(link, stroke) : stroke}</g>;
        })}
        {scene.arrows.map(arrow => {
            const key = JSON.stringify([arrow.from, arrow.to]);
            const hint = arrow.typeMismatch && mismatchHint;
            const stroke = <path key={key}
                className={arrow.carries ? classes?.boardLink : classes?.boardLinkEnds}
                d={arrow.d} fill="none" stroke={arrow.typeMismatch ? colors.error : colors.accent} strokeWidth="2" strokeLinecap="round"
                strokeDasharray={arrow.carries ? undefined : '6 5'} opacity={arrow.carries || arrow.typeMismatch ? undefined : 0.75}
                markerEnd={'url(#' + (arrow.typeMismatch ? errorMarker : marker) + ')'}
                data-testid="content-link" data-from={arrow.from} data-to={arrow.to}>
                {!hint && title && <title>{title(arrow)}</title>}
            </path>;
            return hint ? <g key={key}>{hint(arrow, stroke)}</g> : stroke;
        })}
        <g ref={labelsRef} textAnchor="middle" fontSize={14} fontWeight={600} fill={colors.text}
            stroke={colors.bg} strokeWidth={3} strokeLinejoin="round" paintOrder="stroke">
            {scene.labels.map(({ from, to, text, origin, angle }) => (
                <text key={JSON.stringify([from, to])} data-testid="branch-label" data-from={from} data-to={to}
                    textLength={labelSizes?.get(text)?.w} lengthAdjust={labelSizes && "spacingAndGlyphs"}
                    dominantBaseline="central" transform={`translate(${origin.x} ${origin.y}) rotate(${angle})`}>{text}</text>
            ))}
        </g>
    </>;
}
