import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Tooltip } from '../../ui-foundation/feedback/Tooltip';
import '../../ui-foundation/layout/ResizeHandle.css';
import { MARKDOWN_COLUMN_WIDTHS_ATTRIBUTE } from '../lib/tableColumns';
import './MarkdownTableResizers.css';

const MIN_COLUMN_WIDTH = 48;
const KEYBOARD_STEP = 16;

interface TableHeaders {
    key: number;
    table: HTMLTableElement;
    cells: HTMLTableCellElement[];
}

interface ColumnDrag {
    pointerId: number;
    startX: number;
    scale: number;
    resize: (delta: number) => void;
}

// A grouped header can leave the individual column edges to a lower row.
function columnCells(table: HTMLTableElement): HTMLTableCellElement[] {
    const candidates: HTMLTableCellElement[][] = [];
    let columnCount = 0;
    let section: HTMLElement | null = null;
    const occupiedUntil: number[] = [];

    for (const [rowIndex, row] of Array.from(table.rows).entries()) {
        if (section !== row.parentElement) {
            section = row.parentElement;
            occupiedUntil.length = 0;
        }
        const cells = Array.from(row.cells);
        let column = 0;
        for (const cell of cells) {
            while (occupiedUntil[column] > rowIndex) column++;
            const end = column + cell.colSpan;
            if (cell.rowSpan !== 1) {
                const lastRow = cell.rowSpan === 0 ? Infinity : rowIndex + cell.rowSpan;
                for (let index = column; index < end; index++) occupiedUntil[index] = lastRow;
            }
            column = end;
        }
        const width = Math.max(column, occupiedUntil.findLastIndex(end => end > rowIndex) + 1);
        columnCount = Math.max(columnCount, width);
        if (cells.length === width) candidates.push(cells);
    }

    return candidates.find(cells => cells.length === columnCount) ?? [];
}

function ColumnResizers({ table, cells }: Omit<TableHeaders, 'key'>) {
    // Only columns with handles get a <col>. The browser gives the last column the remainder.
    const adjustable = useMemo(() => cells.slice(0, -1), [cells]);
    const initialWidth = `${100 / (adjustable.length + 1)}%`;
    const columns = useRef<HTMLTableColElement[]>([]);
    const drag = useRef<ColumnDrag | null>(null);

    useLayoutEffect(() => {
        const group = table.ownerDocument.createElement('colgroup');
        group.setAttribute(MARKDOWN_COLUMN_WIDTHS_ATTRIBUTE, '');
        columns.current = adjustable.map(() => {
            const column = table.ownerDocument.createElement('col');
            column.style.width = initialWidth;
            return group.appendChild(column);
        });
        table.insertBefore(group, table.tHead ?? table.tBodies[0] ?? table.rows[0] ?? null);
        return () => {
            drag.current = null;
            group.remove();
        };
    }, [table, adjustable, initialWidth]);

    function beginResize(index: number) {
        // The screen-to-layout ratio also includes transforms on boards and SVG viewBox scaling.
        const scale = table.getBoundingClientRect().width / table.offsetWidth || 1;
        const widths = cells.map(cell => cell.getBoundingClientRect().width / scale);
        const total = widths.reduce((sum, width) => sum + width, 0);
        const direction = getComputedStyle(table).direction === 'rtl' ? -1 : 1;
        // Keep handles usable even when an equal share is already narrower than 48 px.
        const minimum = Math.min(MIN_COLUMN_WIDTH, total / (2 * widths.length));
        const original = widths[index];
        const min = Math.min(original, minimum);
        const max = original + Math.max(0, widths[widths.length - 1] - minimum);

        return {
            scale,
            resize(delta: number) {
                if (!total) return;
                const width = Math.max(min, Math.min(max, original + delta * direction));
                columns.current[index].style.width = `${100 * width / total}%`;
            },
        };
    }

    function startDrag(event: PointerEvent<HTMLButtonElement>, index: number) {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.focus({ preventScroll: true });
        drag.current = { ...beginResize(index), pointerId: event.pointerId, startX: event.clientX };
    }

    function move(event: PointerEvent<HTMLButtonElement>) {
        const active = drag.current;
        if (active?.pointerId !== event.pointerId) return;
        active.resize((event.clientX - active.startX) / active.scale);
    }

    function endDrag(event: PointerEvent<HTMLButtonElement>) {
        if (drag.current?.pointerId === event.pointerId) drag.current = null;
    }

    function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
        if (drag.current || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        event.preventDefault();
        event.stopPropagation();
        const direction = event.key === 'ArrowLeft' ? -1 : 1;
        beginResize(index).resize(direction * KEYBOARD_STEP);
    }

    function reset() {
        if (drag.current) return;
        for (const column of columns.current) column.style.width = initialWidth;
    }

    return adjustable.map((cell, column) => {
        const label = `Resize column ${column + 1}`;
        return createPortal(
            <Tooltip trigger={['hover', 'focus']} title={<>
                <strong>{label}</strong>: Drag or use <strong>Left</strong> and <strong>Right</strong>.
                The <strong>last column</strong> fills the remaining space.
                Double-click or press <strong>Enter</strong> to reset.
            </>}>
                <button
                    type="button"
                    className="markdown-column-resize-handle"
                    aria-label={label}
                    contentEditable={false}
                    onPointerDown={event => startDrag(event, column)}
                    onPointerMove={move}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onLostPointerCapture={endDrag}
                    onKeyDown={event => onKeyDown(event, column)}
                    onDoubleClick={event => { event.stopPropagation(); reset(); }}
                    onClick={event => { event.stopPropagation(); if (event.detail === 0) reset(); }}
                />
            </Tooltip>,
            cell,
            String(column),
        );
    });
}

/** Add the same controls to Markdown tables owned by React, diagram HTML or the visual editor. */
export function MarkdownTableResizers({ container }: { container: HTMLElement | null }) {
    const [headers, setHeaders] = useState<TableHeaders[]>([]);

    useLayoutEffect(() => {
        if (!container) return;
        const keys = new WeakMap<HTMLTableElement, number>();
        let nextKey = 0;

        const refresh = () => {
            const tables = container instanceof HTMLTableElement ? [container] : [...container.querySelectorAll('table')];
            const next: TableHeaders[] = [];
            for (const table of tables) {
                const cells = columnCells(table);
                const key = keys.get(table) ?? nextKey++;
                keys.set(table, key);
                next.push({ key, table, cells });
            }
            setHeaders(previous => {
                const current = next.map(header => {
                    const prior = previous.find(item => item.table === header.table);
                    return prior && prior.cells.length === header.cells.length
                        && prior.cells.every((cell, index) => cell === header.cells[index]) ? prior : header;
                });
                return current.length === previous.length && current.every((item, index) => item === previous[index])
                    ? previous : current;
            });
        };

        refresh();
        const observer = new MutationObserver(refresh);
        observer.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['colspan', 'rowspan'] });
        return () => observer.disconnect();
    }, [container]);

    return headers.map(({ key, ...header }) => <ColumnResizers key={key} {...header} />);
}
