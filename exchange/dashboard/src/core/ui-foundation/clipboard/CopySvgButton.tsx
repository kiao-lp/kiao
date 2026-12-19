import React, { useState } from 'react';
import { Dropdown } from 'antd';
import { IconButton } from '../toolbar/IconButton';
import { setClipboardSvg, setClipboardPng } from './svgClipboard';
import './CopyButton.css';

export const CopySvgButton: React.FC<{
    getSvg: () => Promise<string | null> | string | null;
    className?: string;
}> = ({ getSvg, className = 'ui-copy-button' }) => {
    const [copied, setCopied] = useState(false);
    const [open, setOpen] = useState(false);

    const handleCopy = async (format: 'svg' | 'png') => {
        const svg = await getSvg();
        if (!svg) return;
        try {
            if (format === 'svg') {
                await setClipboardSvg(svg);
            } else {
                await setClipboardPng(svg);
            }
        } catch (e) {
            console.error(`Failed to copy diagram as ${format.toUpperCase()}`, e);
            return;
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };

    return (
        <Dropdown open={open} onOpenChange={setOpen} trigger={['click']} placement="bottomRight" autoFocus menu={{ items: [
            { key: 'svg', label: 'Copy as SVG', onClick: () => void handleCopy('svg') },
            { key: 'png', label: 'Copy as PNG', onClick: () => void handleCopy('png') },
        ] }}>
            <IconButton type="plain" className={className} label="Copy image" tooltip icon={copied ? '✓' : 'IMG ▾'}
                aria-haspopup="menu" aria-expanded={open} />
        </Dropdown>
    );
};
