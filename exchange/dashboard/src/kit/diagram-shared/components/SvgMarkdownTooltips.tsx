import { useEffect, type RefObject } from 'react';
import { MARKDOWN_COLUMN_HANDLE_SELECTOR } from '@kiao-dashboard-core';
import { DiagramMarkdown } from './DiagramMarkdown';

export interface SvgMarkdownTooltipItem {
    id: string;
    description: string;
    x: number;
    y: number;
    isOnRight?: boolean;
}

function cssAttributeValue(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function SvgMarkdownTooltips({ svgRef, prefix, items }: {
    svgRef: RefObject<SVGSVGElement | null>;
    prefix: 'archdia' | 'graph';
    items: readonly SvgMarkdownTooltipItem[];
}) {
    const anchor = `data-${prefix}-id`;
    const tip = `data-${prefix}-tip`;

    useEffect(() => {
        const svg = svgRef.current;
        if (!svg || items.length === 0) return;

        function focusResizeHandle(event: KeyboardEvent) {
            if (event.key !== 'Enter' || !(event.target instanceof Element)) return;
            const id = event.target.getAttribute(anchor);
            if (id === null) return;
            const handle = svg!.querySelector<HTMLButtonElement>(
                `[${tip}="${cssAttributeValue(id)}"] ${MARKDOWN_COLUMN_HANDLE_SELECTOR}`,
            );
            if (!handle) return;
            event.preventDefault();
            handle.focus();
        }

        svg.addEventListener('keydown', focusResizeHandle);
        return () => svg.removeEventListener('keydown', focusResizeHandle);
    }, [svgRef, anchor, tip, items.length]);

    if (items.length === 0) return null;
    const activeSvg = `svg:not(.${prefix}-dragging):not(.${prefix}-editing)`;
    const interactive = `[${tip}]:has(${MARKDOWN_COLUMN_HANDLE_SELECTOR})`;
    // Allow the pointer to cross from the shape or relation to the table. Static SVG keeps its CSS hover.
    const css = [
        `${activeSvg} ${interactive} { display: block; visibility: hidden; transition: visibility 0s 350ms; }`,
        `${activeSvg} ${interactive} .${prefix}-tooltip-body { pointer-events: auto; }`,
        `${activeSvg} ${interactive}:is(:hover, :focus-within) { visibility: visible; transition-delay: 0s; }`,
        ...items.map(item => {
            const id = cssAttributeValue(item.id);
            return `${activeSvg}:has([${anchor}="${id}"]:hover) [${tip}="${id}"] { display: block; visibility: visible; transition-delay: 0s; }
${activeSvg}:has([${anchor}="${id}"]:focus) [${tip}="${id}"]:has(${MARKDOWN_COLUMN_HANDLE_SELECTOR}) { visibility: visible; transition-delay: 0s; }`;
        }),
    ].join('\n');

    return <>
        <style>{css}</style>
        {items.map(item => (
            <foreignObject
                key={item.id}
                x={item.x}
                y={item.y}
                width={320}
                height={1}
                className={`${prefix}-inline-tooltip`}
                {...{ [tip]: item.id }}
                style={{ overflow: 'visible', pointerEvents: 'none' }}
            >
                <div style={{ display: 'flex', justifyContent: item.isOnRight ? 'flex-end' : 'flex-start' }}>
                    <DiagramMarkdown className={`${prefix}-tooltip-body`}>{item.description}</DiagramMarkdown>
                </div>
            </foreignObject>
        ))}
    </>;
}
