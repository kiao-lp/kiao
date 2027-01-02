import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Dropdown } from 'antd';
import { ZoomInOutlined } from '@ant-design/icons';
import { KEEP_MENU_IN_VIEWPORT } from '../interactions/menuPlacement';
import { IconButton } from '../toolbar/IconButton';
import './zoom.css';

const DEFAULT_ZOOM_LEVELS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
export const READING_ZOOM_LEVELS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const DRAG_THRESHOLD = 4;
const KEYBOARD_STEP = 5;
const percentage = (zoom: number) => `${Math.round(zoom * 100)}%`;

interface ZoomControlProps {
    label?: string;
    zoom: number;
    onZoomChange: (zoom: number) => void;
    zoomLevels?: readonly number[];
    disabled?: boolean;
    className?: string;
}

export type CodeZoomControlProps = Pick<ZoomControlProps, 'zoom' | 'onZoomChange'>;

export function CodeZoomControl(props: CodeZoomControlProps) {
    return <ZoomControl {...props} label="Code zoom" zoomLevels={READING_ZOOM_LEVELS} />;
}

interface Press {
    pointerId: number;
    x: number;
    y: number;
    zoom: number;
}

export const ZoomControl: React.FC<ZoomControlProps> = ({
    label = 'Zoom', zoom, onZoomChange, zoomLevels, disabled = false, className,
}) => {
    const [open, setOpen] = useState(false);
    const press = useRef<Press | null>(null);
    const dragged = useRef(false);
    const [line, setLine] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
    const presets = zoomLevels?.length ? zoomLevels : DEFAULT_ZOOM_LEVELS;
    const min = Math.min(...presets);
    const max = Math.max(...presets);
    // A drag or wheel can leave the current value between two presets.
    const levels = presets.includes(zoom) ? presets : [...presets, zoom].sort((a, b) => a - b);

    const changePercent = (percent: number) => {
        const next = Math.min(max, Math.max(min, Math.round(percent) / 100));
        if (next !== zoom) onZoomChange(next);
    };

    const start = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (disabled || event.button !== 0 || press.current) return;
        dragged.current = false;
        press.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, zoom };
        event.currentTarget.setPointerCapture?.(event.pointerId);
    };

    const move = (event: React.PointerEvent<HTMLButtonElement>) => {
        const origin = press.current;
        if (!origin || origin.pointerId !== event.pointerId) return;
        const dx = event.clientX - origin.x;
        if (!dragged.current) {
            if (Math.max(Math.abs(dx), Math.abs(event.clientY - origin.y)) < DRAG_THRESHOLD) return;
            dragged.current = true;
            setOpen(false);
        }
        const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
        setLine({ x1: left + width / 2, y1: top + height / 2, x2: event.clientX, y2: event.clientY });
        changePercent(origin.zoom * 100 + dx);
    };

    const finish = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (press.current?.pointerId !== event.pointerId) return;
        press.current = null;
        setLine(null);
    };

    const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
        if (open || event.altKey || event.ctrlKey || event.metaKey) return;
        switch (event.key) {
            case 'ArrowLeft': case 'ArrowDown': changePercent(zoom * 100 - KEYBOARD_STEP); break;
            case 'ArrowRight': case 'ArrowUp': changePercent(zoom * 100 + KEYBOARD_STEP); break;
            case 'Home': changePercent(min * 100); break;
            case 'End': changePercent(max * 100); break;
            default: return;
        }
        event.preventDefault();
        event.stopPropagation();
    };

    return <>
        <Dropdown {...KEEP_MENU_IN_VIEWPORT} autoFocus trigger={['click']} placement="bottomRight"
            disabled={disabled} open={open} onOpenChange={setOpen} menu={{
                selectable: true, selectedKeys: [String(zoom)],
                style: { maxHeight: '80dvh', overflowY: 'auto' },
                items: levels.map(level => ({ key: String(level), label: percentage(level), 'aria-current': level === zoom })),
                onClick: ({ key }) => { onZoomChange(Number(key)); setOpen(false); },
            }}>
            <IconButton label={label} className={className} disabled={disabled}
                icon={<ZoomInOutlined aria-hidden />} style={{ touchAction: 'none', userSelect: 'none' }}
                aria-haspopup="menu" aria-expanded={open} aria-description={percentage(zoom)}
                tooltip={<><strong>{label}</strong>: {percentage(zoom)}</>}
                onPointerDown={start} onPointerMove={move} onPointerUp={finish}
                onPointerCancel={finish} onLostPointerCapture={finish}
                onClickCapture={event => {
                    // A captured pointer also clicks the button on release. Keyboard clicks have no count.
                    if (dragged.current && event.detail !== 0) {
                        event.preventDefault();
                        event.stopPropagation();
                    }
                }}
                onDoubleClick={() => {
                    if (dragged.current) return;
                    setOpen(false);
                    onZoomChange(1);
                }}
                onKeyDown={onKeyDown}
            />
        </Dropdown>
        {line && createPortal(
            <svg aria-hidden="true" className="cms-zoom-guide"><line {...line} /></svg>,
            document.body,
        )}
    </>;
};
